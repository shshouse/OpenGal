// 采集页：持有一条常驻的桌面视频流，按需算变化分、拼图。
// 只在隐藏窗口里运行，不参与界面；对主进程只暴露 globalThis 上的几个函数。

import {
  CHANGE_FLOOR,
  SCAN_H,
  SCAN_W,
  hsvDiffScore,
  pickKeyframes,
  toHsv,
  type SampledFrame,
  type ScreenPulse,
} from '@shared/presence/screen'

const SHEET_W = 798
const SHEET_H = 450
const TILE_W = SHEET_W / 2
const TILE_H = SHEET_H / 2
const PEAK_WINDOW_MS = 60_000
const SAMPLE_GAP_MS = 320
/** 拼图时最多同时留着的候选位图，超出按分数淘汰 */
const CANDIDATE_KEEP = 8

interface Sample extends SampledFrame {
  index: number
}

let stream: MediaStream | null = null
let video: HTMLVideoElement | null = null
let scanCtx: CanvasRenderingContext2D | null = null
let frameCanvas: HTMLCanvasElement | null = null
let frameCtx: CanvasRenderingContext2D | null = null
let sheetCanvas: HTMLCanvasElement | null = null
let sheetCtx: CanvasRenderingContext2D | null = null

let prevHsv: Uint8Array | null = null
let lastScore = 0
let lastChangedAt = 0
let pulseHistory: Array<{ at: number; score: number }> = []

let looking = false
let samples: Sample[] = []
const bitmaps = new Map<number, ImageBitmap>()
let latestIndex = -1

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('采集画布不可用')
  return ctx
}

async function start(sourceId: string): Promise<{ width: number; height: number }> {
  stop()
  // 桌面源走 Chromium 的私有约束，标准 MediaTrackConstraints 里没有这几项
  const constraints = {
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'desktop',
        chromeMediaSourceId: sourceId,
        maxWidth: SHEET_W,
        maxHeight: SHEET_H,
        maxFrameRate: 5,
      },
    },
  } as unknown as MediaStreamConstraints
  stream = await navigator.mediaDevices.getUserMedia(constraints)
  const element = document.createElement('video')
  element.srcObject = stream
  element.muted = true
  await element.play()
  await new Promise<void>((resolve, reject) => {
    if (element.readyState >= 2) {
      resolve()
      return
    }
    element.addEventListener('loadeddata', () => resolve(), { once: true })
    setTimeout(() => reject(new Error('采集流没有出帧')), 5000)
  })
  video = element

  const scan = document.createElement('canvas')
  scan.width = SCAN_W
  scan.height = SCAN_H
  scanCtx = context2d(scan)

  frameCanvas = document.createElement('canvas')
  frameCanvas.width = SHEET_W
  frameCanvas.height = SHEET_H
  frameCtx = context2d(frameCanvas)

  sheetCanvas = document.createElement('canvas')
  sheetCanvas.width = SHEET_W
  sheetCanvas.height = SHEET_H
  sheetCtx = context2d(sheetCanvas)

  prevHsv = null
  lastScore = 0
  lastChangedAt = Date.now()
  pulseHistory = []
  return { width: element.videoWidth, height: element.videoHeight }
}

function stop(): void {
  stream?.getTracks().forEach((track) => track.stop())
  stream = null
  video = null
  scanCtx = null
  frameCtx = null
  sheetCtx = null
  prevHsv = null
  releaseBitmaps()
}

function releaseBitmaps(): void {
  for (const bitmap of bitmaps.values()) bitmap.close()
  bitmaps.clear()
  samples = []
  latestIndex = -1
}

/** 读当前帧并打分，同时推进变化时间。 */
function readScore(): number {
  if (!video || !scanCtx) return 0
  scanCtx.drawImage(video, 0, 0, SCAN_W, SCAN_H)
  const hsv = toHsv(scanCtx.getImageData(0, 0, SCAN_W, SCAN_H).data)
  const score = prevHsv ? hsvDiffScore(prevHsv, hsv) : 0
  prevHsv = hsv
  lastScore = score
  const now = Date.now()
  if (score >= CHANGE_FLOOR) lastChangedAt = now
  pulseHistory.push({ at: now, score })
  pulseHistory = pulseHistory.filter((item) => now - item.at <= PEAK_WINDOW_MS)
  return score
}

function pulse(): ScreenPulse {
  if (looking) {
    return { score: lastScore, peakScore: lastScore, changedAt: lastChangedAt, sampledAt: Date.now() }
  }
  readScore()
  const peakScore = pulseHistory.reduce((max, item) => (item.score > max ? item.score : max), 0)
  return { score: lastScore, peakScore, changedAt: lastChangedAt, sampledAt: Date.now() }
}

function evictOverflow(): void {
  while (bitmaps.size > CANDIDATE_KEEP) {
    const victim = [...bitmaps.keys()]
      .filter((index) => index !== latestIndex)
      .sort((a, b) => (samples[a]?.score ?? 0) - (samples[b]?.score ?? 0))[0]
    if (victim === undefined) return
    bitmaps.get(victim)?.close()
    bitmaps.delete(victim)
  }
}

/** 看一眼：抓 ms 毫秒，挑出关键时刻拼成一张图。 */
async function sheet(ms: number): Promise<{
  png: string
  frames: SampledFrame[]
  width: number
  height: number
}> {
  if (looking) throw new Error('正在看屏幕，请稍后再试')
  looking = true
  releaseBitmaps()
  try {
    const started = Date.now()
    let index = 0
    while (Date.now() - started < ms) {
      const score = readScore()
      const sample: Sample = { index, at: Date.now() - started, score }
      samples.push(sample)
      if (frameCanvas && frameCtx) {
        frameCtx.drawImage(video!, 0, 0, SHEET_W, SHEET_H)
        bitmaps.set(index, await createImageBitmap(frameCanvas))
        latestIndex = index
        evictOverflow()
      }
      index += 1
      await new Promise((resolve) => setTimeout(resolve, SAMPLE_GAP_MS))
    }

    const chosen = pickKeyframes(samples, 4, 800)
    const frames = chosen
      .map((index) => samples[index])
      .filter((sample): sample is Sample => sample !== undefined)
    return { png: compose(chosen), frames, width: SHEET_W, height: SHEET_H }
  } finally {
    releaseBitmaps()
    looking = false
  }
}

function compose(chosen: readonly number[]): string {
  if (!sheetCtx || !sheetCanvas) throw new Error('拼图画布不可用')
  sheetCtx.fillStyle = '#0b0b0c'
  sheetCtx.fillRect(0, 0, SHEET_W, SHEET_H)
  const cells: Array<[number, number, number, number]> = chosen.length <= 1
    ? [[0, 0, SHEET_W, SHEET_H]]
    : [
        [0, 0, TILE_W, TILE_H],
        [TILE_W, 0, TILE_W, TILE_H],
        [0, TILE_H, TILE_W, TILE_H],
        [TILE_W, TILE_H, TILE_W, TILE_H],
      ]
  chosen.forEach((index, order) => {
    const cell = cells[order]
    const bitmap = bitmaps.get(index)
    if (!cell || !bitmap) return
    const [x, y, w, h] = cell
    sheetCtx!.drawImage(bitmap, x, y, w, h)
  })
  if (chosen.length > 1) {
    sheetCtx.font = '500 16px system-ui, sans-serif'
    sheetCtx.textBaseline = 'top'
    chosen.forEach((index, order) => {
      const cell = cells[order]
      if (!cell) return
      const [x, y] = cell
      sheetCtx!.fillStyle = 'rgba(0,0,0,0.55)'
      sheetCtx!.fillRect(x + 6, y + 6, 22, 22)
      sheetCtx!.fillStyle = '#ffffff'
      sheetCtx!.fillText(String(order + 1), x + 13, y + 8)
    })
  }
  return sheetCanvas.toDataURL('image/png')
}

const WITNESS_TILE_H = 720
const WITNESS_MAX_TILE_W = 1280
const WITNESS_SHEET_W = 1600
const WITNESS_SHEET_H = 900

interface WitnessStreamEntry {
  sourceId: string
  stream: MediaStream
  video: HTMLVideoElement
}

let witnessStreams: WitnessStreamEntry[] = []
let witnessScanCtx: CanvasRenderingContext2D | null = null
let witnessCanvas: HTMLCanvasElement | null = null
let witnessCtx: CanvasRenderingContext2D | null = null
let witnessPrevHsv: Uint8Array | null = null
let composeCanvas: HTMLCanvasElement | null = null
let composeCtx: CanvasRenderingContext2D | null = null

async function openDesktopVideo(
  sourceId: string,
  maxWidth: number,
  maxHeight: number,
  maxFrameRate: number,
): Promise<{ stream: MediaStream; video: HTMLVideoElement }> {
  const constraints = {
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'desktop',
        chromeMediaSourceId: sourceId,
        maxWidth,
        maxHeight,
        maxFrameRate,
      },
    },
  } as unknown as MediaStreamConstraints
  const s = await navigator.mediaDevices.getUserMedia(constraints)
  const el = document.createElement('video')
  el.srcObject = s
  el.muted = true
  await el.play()
  await new Promise<void>((resolve, reject) => {
    if (el.readyState >= 2) {
      resolve()
      return
    }
    el.addEventListener('loadeddata', () => resolve(), { once: true })
    setTimeout(() => reject(new Error('见证采集流没有出帧')), 5000)
  })
  return { stream: s, video: el }
}

function witnessClose(): void {
  for (const entry of witnessStreams) {
    entry.stream.getTracks().forEach((track) => track.stop())
  }
  witnessStreams = []
  witnessScanCtx = null
  witnessCanvas = null
  witnessCtx = null
  witnessPrevHsv = null
}

async function witnessOpen(sources: Array<{ sourceId: string }>): Promise<number> {
  witnessClose()
  const opened: WitnessStreamEntry[] = []
  try {
    for (const src of sources) {
      const { stream: s, video: el } = await openDesktopVideo(
        src.sourceId,
        WITNESS_MAX_TILE_W,
        WITNESS_TILE_H,
        1,
      )
      opened.push({ sourceId: src.sourceId, stream: s, video: el })
    }
  } catch (err) {
    for (const entry of opened) {
      entry.stream.getTracks().forEach((track) => track.stop())
    }
    throw err
  }
  witnessStreams = opened
  const scan = document.createElement('canvas')
  scan.width = SCAN_W
  scan.height = SCAN_H
  witnessScanCtx = context2d(scan)
  witnessCanvas = document.createElement('canvas')
  witnessCanvas.width = WITNESS_MAX_TILE_W
  witnessCanvas.height = WITNESS_TILE_H
  witnessCtx = context2d(witnessCanvas)
  witnessPrevHsv = null
  return witnessStreams.length
}

function witnessGrab(): { dataUrl: string; score: number } {
  if (witnessStreams.length === 0 || !witnessCanvas || !witnessCtx || !witnessScanCtx) {
    throw new Error('见证采集流未启动')
  }
  const widths = witnessStreams.map((entry) => {
    const vw = entry.video.videoWidth || WITNESS_MAX_TILE_W
    const vh = entry.video.videoHeight || WITNESS_TILE_H
    return Math.min(WITNESS_MAX_TILE_W, Math.max(1, Math.round(vw * (WITNESS_TILE_H / vh))))
  })
  const totalW = widths.reduce((sum, w) => sum + w, 0)
  if (witnessCanvas.width !== totalW || witnessCanvas.height !== WITNESS_TILE_H) {
    witnessCanvas.width = totalW
    witnessCanvas.height = WITNESS_TILE_H
    witnessCtx = context2d(witnessCanvas)
  }
  let x = 0
  for (let i = 0; i < witnessStreams.length; i++) {
    const entry = witnessStreams[i]!
    const w = widths[i]!
    witnessCtx.drawImage(entry.video, x, 0, w, WITNESS_TILE_H)
    x += w
  }
  witnessScanCtx.drawImage(witnessCanvas, 0, 0, SCAN_W, SCAN_H)
  const hsv = toHsv(witnessScanCtx.getImageData(0, 0, SCAN_W, SCAN_H).data)
  const score = witnessPrevHsv ? hsvDiffScore(witnessPrevHsv, hsv) : 255
  witnessPrevHsv = hsv
  return {
    dataUrl: witnessCanvas.toDataURL('image/jpeg', 0.7),
    score,
  }
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片解码失败'))
    img.src = dataUrl
  })
}

async function composeSheet(dataUrls: string[], labels: string[]): Promise<string> {
  if (!composeCanvas || !composeCtx) {
    composeCanvas = document.createElement('canvas')
    composeCanvas.width = WITNESS_SHEET_W
    composeCanvas.height = WITNESS_SHEET_H
    composeCtx = context2d(composeCanvas)
  }
  composeCtx.fillStyle = '#0b0b0c'
  composeCtx.fillRect(0, 0, WITNESS_SHEET_W, WITNESS_SHEET_H)

  const cellW = WITNESS_SHEET_W / 2
  const cellH = WITNESS_SHEET_H / 2
  const cells: Array<[number, number, number, number]> =
    dataUrls.length <= 1
      ? [[0, 0, WITNESS_SHEET_W, WITNESS_SHEET_H]]
      : [
          [0, 0, cellW, cellH],
          [cellW, 0, cellW, cellH],
          [0, cellH, cellW, cellH],
          [cellW, cellH, cellW, cellH],
        ]

  const count = Math.min(dataUrls.length, 4)
  for (let i = 0; i < count; i++) {
    const url = dataUrls[i]
    const cell = cells[i]
    if (!url || !cell) continue
    const [cx, cy, cw, ch] = cell
    const img = await loadImage(url)
    const scale = Math.min(cw / Math.max(1, img.naturalWidth), ch / Math.max(1, img.naturalHeight))
    const dw = Math.round(img.naturalWidth * scale)
    const dh = Math.round(img.naturalHeight * scale)
    const dx = cx + Math.floor((cw - dw) / 2)
    const dy = cy + Math.floor((ch - dh) / 2)
    composeCtx.drawImage(img, dx, dy, dw, dh)

    const label = labels[i] ?? String(i + 1)
    composeCtx.font = '600 18px system-ui, sans-serif'
    composeCtx.textBaseline = 'top'
    const textW = Math.ceil(composeCtx.measureText(label).width)
    composeCtx.fillStyle = 'rgba(0,0,0,0.65)'
    composeCtx.fillRect(cx + 8, cy + 8, textW + 14, 26)
    composeCtx.fillStyle = '#ffffff'
    composeCtx.fillText(label, cx + 15, cy + 11)
  }

  return composeCanvas.toDataURL('image/jpeg', 0.8)
}

Object.assign(globalThis, {
  __screenStart: start,
  __screenStop: stop,
  __screenPulse: pulse,
  __screenSheet: sheet,
  __witnessOpen: witnessOpen,
  __witnessGrab: witnessGrab,
  __witnessClose: witnessClose,
  __composeSheet: composeSheet,
})
