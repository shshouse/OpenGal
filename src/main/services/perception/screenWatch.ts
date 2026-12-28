// 屏幕观察：一条常驻的桌面视频流，按需读变化分或抓一小段拼成图。
//
// 用隐藏窗口持有视频流，而不是反复调 desktopCapturer.getSources：后者每次都要新建
// 一次采集会话，实测单次 575ms，按秒轮询会吃掉一个核。常驻流上取一帧只要 1.3ms。

import { BrowserWindow, desktopCapturer, screen } from 'electron'
import { join } from 'node:path'
import type { SampledFrame, ScreenPulse } from '@shared/presence/screen'
import type { WitnessDisplayInfo } from '@shared/witness/types'
import { logBus } from '../infra/logBus'
import { getErrorMessage } from '@shared/app/errors'

const PULSE_MS = 3_000
/** 隐藏窗口里的一次调用最多等这么久，超时就当采集卡死 */
const CALL_TIMEOUT_MS = 40_000

let win: BrowserWindow | null = null
let bootingWindow: Promise<BrowserWindow> | null = null
let watchStreamBooting: Promise<BrowserWindow> | null = null
let watchStreamStarted = false
let enabled = false
let witnessActive = false
let timer: ReturnType<typeof setInterval> | null = null
let pulse: ScreenPulse | null = null
let polling = false

function pageSource(): { url?: string; file?: string } {
  // 开发期由 electron-vite 注入渲染层地址；打包后没有这个变量，直接读构建产物
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) return { url: `${devUrl}/capture.html` }
  return { file: join(__dirname, '../renderer/capture.html') }
}

async function withTimeout<T>(task: Promise<T>, ms: number, label: string): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timerId = setTimeout(() => reject(new Error(`${label}超时`)), ms)
      }),
    ])
  } finally {
    if (timerId) clearTimeout(timerId)
  }
}

export async function ensureCaptureWindow(): Promise<BrowserWindow> {
  if (win && !win.isDestroyed()) return win
  if (bootingWindow) return bootingWindow
  bootingWindow = (async () => {
    const created = new BrowserWindow({
      show: false,
      width: 320,
      height: 200,
      skipTaskbar: true,
      focusable: false,
      webPreferences: { backgroundThrottling: false },
    })
    created.webContents.on('render-process-gone', () => {
      if (win === created) {
        win = null
        pulse = null
        watchStreamStarted = false
        witnessActive = false
      }
    })
    const source = pageSource()
    if (source.url) await created.loadURL(source.url)
    else await created.loadFile(source.file!)
    win = created
    return created
  })()
  try {
    return await bootingWindow
  } finally {
    bootingWindow = null
  }
}

async function bootWatchStream(): Promise<BrowserWindow> {
  const target = await ensureCaptureWindow()
  if (watchStreamStarted && win === target) return target
  if (watchStreamBooting) return watchStreamBooting
  watchStreamBooting = (async () => {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 0, height: 0 },
    })
    const primary = sources.find((item) => item.display_id !== '') ?? sources[0]
    if (!primary) throw new Error('没有可用的显示器')

    await withTimeout(
      target.webContents.executeJavaScript(`window.__screenStart(${JSON.stringify(primary.id)})`),
      CALL_TIMEOUT_MS,
      '启动屏幕采集',
    )
    watchStreamStarted = true
    return target
  })()
  try {
    return await watchStreamBooting
  } finally {
    watchStreamBooting = null
  }
}

async function sampleOnce(): Promise<void> {
  if (polling || !win || win.isDestroyed() || !watchStreamStarted) return
  polling = true
  try {
    const next = (await win.webContents.executeJavaScript('window.__screenPulse()')) as ScreenPulse
    pulse = next
  } catch (err) {
    pulse = null
    watchStreamStarted = false
    logBus.warn('screen', `读取屏幕状态失败: ${getErrorMessage(err)}`)
    maybeDestroyWindow()
  } finally {
    polling = false
  }
}

function maybeDestroyWindow(): void {
  if (enabled || witnessActive) return
  destroyWindow()
}

/** 开启后立刻建流并开始采样；关闭时若无其他采集方则销毁窗口，不留后台采集。 */
export function setScreenWatchEnabled(next: boolean): void {
  if (next === enabled) return
  enabled = next
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  if (!next) {
    watchStreamStarted = false
    pulse = null
    if (win && !win.isDestroyed()) {
      if (witnessActive) {
        void win.webContents.executeJavaScript('window.__screenStop()').catch(() => {})
      } else {
        destroyWindow()
      }
    }
    return
  }
  void bootWatchStream()
    .then(() => sampleOnce())
    .catch((err) => logBus.warn('screen', `屏幕观察未能启动: ${getErrorMessage(err)}`))
  timer = setInterval(() => {
    void sampleOnce()
  }, PULSE_MS)
}

export function getScreenPulse(): ScreenPulse | null {
  return enabled ? pulse : null
}

export function isScreenWatchEnabled(): boolean {
  return enabled
}

/** 看一眼：抓 ms 毫秒，返回拼好的图和每格的时间点。 */
export async function lookAtScreen(
  ms: number,
): Promise<{ png: string; frames: SampledFrame[] } | null> {
  if (!enabled) return null
  try {
    const target = await bootWatchStream()
    return (await withTimeout(
      target.webContents.executeJavaScript(`window.__screenSheet(${ms})`),
      CALL_TIMEOUT_MS,
      '查看屏幕',
    )) as { png: string; frames: SampledFrame[] }
  } catch (err) {
    logBus.warn('screen', `查看屏幕失败: ${getErrorMessage(err)}`)
    watchStreamStarted = false
    maybeDestroyWindow()
    return null
  }
}

export async function listWitnessDisplays(): Promise<WitnessDisplayInfo[]> {
  const displays = screen.getAllDisplays()
  const primaryId = String(screen.getPrimaryDisplay().id)
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 0, height: 0 },
  })
  const out: WitnessDisplayInfo[] = []
  for (let i = 0; i < displays.length; i++) {
    const d = displays[i]!
    const id = String(d.id)
    const matched =
      sources.find((s) => s.display_id && s.display_id === id) ?? sources[i]
    if (!matched) continue
    const isPrimary = id === primaryId
    out.push({
      id,
      sourceId: matched.id,
      label: `屏幕${i + 1}${isPrimary ? '（主屏）' : ''} ${d.size.width}×${d.size.height}`,
      width: d.size.width,
      height: d.size.height,
      isPrimary,
    })
  }
  return out
}

export async function witnessOpen(sourceIds: string[]): Promise<number> {
  const target = await ensureCaptureWindow()
  const payload = sourceIds.map((sourceId) => ({ sourceId }))
  const count = (await withTimeout(
    target.webContents.executeJavaScript(`window.__witnessOpen(${JSON.stringify(payload)})`),
    CALL_TIMEOUT_MS,
    '启动见证屏幕采集',
  )) as number
  witnessActive = count > 0
  return count
}

export async function witnessGrab(): Promise<{ dataUrl: string; score: number }> {
  if (!win || win.isDestroyed() || !witnessActive) {
    throw new Error('见证采集窗口未就绪')
  }
  return (await withTimeout(
    win.webContents.executeJavaScript('window.__witnessGrab()'),
    CALL_TIMEOUT_MS,
    '截取见证画面',
  )) as { dataUrl: string; score: number }
}

export async function witnessClose(): Promise<void> {
  witnessActive = false
  if (win && !win.isDestroyed()) {
    if (enabled) {
      await win.webContents.executeJavaScript('window.__witnessClose()').catch(() => {})
    } else {
      destroyWindow()
    }
  }
}

export async function composeSheet(dataUrls: string[], labels: string[]): Promise<string> {
  const target = await ensureCaptureWindow()
  try {
    return (await withTimeout(
      target.webContents.executeJavaScript(
        `window.__composeSheet(${JSON.stringify(dataUrls)}, ${JSON.stringify(labels)})`,
      ),
      CALL_TIMEOUT_MS,
      '拼接见证画面',
    )) as string
  } finally {
    maybeDestroyWindow()
  }
}

function destroyWindow(): void {
  watchStreamStarted = false
  witnessActive = false
  if (!win || win.isDestroyed()) {
    win = null
    return
  }
  const target = win
  win = null
  try {
    target.destroy()
  } catch {
    /* 已经没了 */
  }
}

export function disposeScreenWatch(): void {
  enabled = false
  witnessActive = false
  if (timer) clearInterval(timer)
  timer = null
  pulse = null
  destroyWindow()
}
