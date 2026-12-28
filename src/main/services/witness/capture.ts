import fs from 'node:fs'
import type { WitnessConfig } from '@shared/app/config'
import { CHANGE_FLOOR } from '@shared/presence/screen'
import { getErrorMessage } from '@shared/app/errors'
import { logBus } from '../infra/logBus'
import { isScreenLocked, sampleForegroundNow } from '../perception/envContext'
import {
  listWitnessDisplays,
  witnessClose,
  witnessGrab,
  witnessOpen,
} from '../perception/screenWatch'
import {
  capSpoolFrames,
  incrementLastSpoolUnchanged,
  writeSpoolFrame,
  type SpoolFrame,
} from './spool'

const DATA_URL_JPEG_PREFIX = 'data:image/jpeg;base64,'
const MAX_SPOOL_SECONDS = 2 * 3600

export function shouldExcludeWindow(
  fg: { app: string; title: string } | null,
  keywords: readonly string[],
): boolean {
  if (!fg || keywords.length === 0) return false
  const haystack = `${fg.app} ${fg.title}`.toLowerCase()
  if (!haystack.trim()) return false
  for (const kw of keywords) {
    const clean = kw.trim().toLowerCase()
    if (clean && haystack.includes(clean)) return true
  }
  return false
}

function decodeJpegDataUrl(dataUrl: string): Buffer | null {
  if (dataUrl.startsWith(DATA_URL_JPEG_PREFIX)) {
    return Buffer.from(dataUrl.slice(DATA_URL_JPEG_PREFIX.length), 'base64')
  }
  const idx = dataUrl.indexOf(';base64,')
  if (idx === -1) return null
  return Buffer.from(dataUrl.slice(idx + 8), 'base64')
}

export class WitnessCapturer {
  private timer: ReturnType<typeof setInterval> | null = null
  private grabbing = false
  private running = false
  private currentIntervalMs = 0
  private openedKey = ''
  private openedDisplayIds: string[] = []
  private lastFrame: SpoolFrame | null = null
  private getConfig: () => WitnessConfig

  constructor(getConfig: () => WitnessConfig) {
    this.getConfig = getConfig
  }

  private async ensureStreams(requestedIds: readonly string[]): Promise<boolean> {
    const displays = await listWitnessDisplays()
    if (displays.length === 0) return false
    const selected =
      requestedIds.length > 0
        ? displays.filter((d) => requestedIds.includes(d.id))
        : []
    const chosen =
      selected.length > 0
        ? selected
        : [displays.find((d) => d.isPrimary) ?? displays[0]!]
    const key = chosen.map((d) => d.sourceId).join('|')
    if (key === this.openedKey && this.openedDisplayIds.length > 0) return true

    await witnessOpen(chosen.map((d) => d.sourceId))
    this.openedKey = key
    this.openedDisplayIds = chosen.map((d) => d.id)
    this.lastFrame = null
    return true
  }

  private async tick(): Promise<void> {
    if (!this.running || this.grabbing) return
    if (isScreenLocked()) return

    const cfg = this.getConfig()
    const fg = sampleForegroundNow()
    if (shouldExcludeWindow(fg, cfg.excludeKeywords)) return

    this.grabbing = true
    try {
      const ok = await this.ensureStreams(cfg.displayIds)
      if (!ok || !this.running) return

      const { dataUrl, score } = await witnessGrab()
      if (!this.running) return

      if (this.lastFrame && fs.existsSync(this.lastFrame.metaPath) && score < CHANGE_FLOOR) {
        incrementLastSpoolUnchanged(this.lastFrame)
        return
      }

      const bytes = decodeJpegDataUrl(dataUrl)
      if (!bytes || bytes.byteLength === 0) return

      const saved = writeSpoolFrame({
        ts: Date.now(),
        jpegBytes: bytes,
        app: fg?.app ?? '',
        title: fg?.title ?? '',
        displayIds: this.openedDisplayIds,
      })
      this.lastFrame = saved
      const maxFrames = Math.max(10, Math.ceil(MAX_SPOOL_SECONDS / Math.max(3, cfg.captureIntervalSec)))
      capSpoolFrames(maxFrames)
    } catch (err) {
      this.openedKey = ''
      logBus.warn('witness', `截取见证画面失败: ${getErrorMessage(err)}`)
    } finally {
      this.grabbing = false
    }
  }

  start(): void {
    const cfg = this.getConfig()
    const intervalMs = Math.max(3, cfg.captureIntervalSec) * 1000
    if (this.running && this.currentIntervalMs === intervalMs) {
      // 屏幕选择变动时在下一次采集平滑重开流
      return
    }
    this.running = true
    this.currentIntervalMs = intervalMs
    if (this.timer) clearInterval(this.timer)
    this.timer = setInterval(() => {
      void this.tick()
    }, intervalMs)
    void this.tick()
  }

  async stop(): Promise<void> {
    this.running = false
    this.currentIntervalMs = 0
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.openedKey = ''
    this.openedDisplayIds = []
    this.lastFrame = null
    await witnessClose()
  }
}
