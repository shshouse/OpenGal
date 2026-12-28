import fs from 'node:fs'
import path from 'node:path'
import { getDataRoot } from '../infra/paths'

export interface SpoolSidecar {
  ts: number
  app: string
  title: string
  displayIds: string[]
  unchangedCount: number
}

export interface SpoolFrame {
  ts: number
  imagePath: string
  metaPath: string
  meta: SpoolSidecar
}

export function getWitnessSpoolRoot(overrideRoot?: string): string {
  return overrideRoot ?? path.join(getDataRoot(), 'witness-spool')
}

function dayFolderName(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function writeSpoolFrame(
  input: {
    ts: number
    jpegBytes: Buffer | Uint8Array
    app: string
    title: string
    displayIds: string[]
  },
  overrideRoot?: string,
): SpoolFrame {
  const root = getWitnessSpoolRoot(overrideRoot)
  const dayDir = path.join(root, dayFolderName(input.ts))
  fs.mkdirSync(dayDir, { recursive: true })

  let ts = Math.floor(input.ts)
  while (fs.existsSync(path.join(dayDir, `${ts}.json`))) {
    ts += 1
  }
  const imagePath = path.join(dayDir, `${ts}.jpg`)
  const metaPath = path.join(dayDir, `${ts}.json`)
  const meta: SpoolSidecar = {
    ts,
    app: input.app,
    title: input.title,
    displayIds: [...input.displayIds],
    unchangedCount: 0,
  }
  fs.writeFileSync(imagePath, input.jpegBytes)
  fs.writeFileSync(metaPath, JSON.stringify(meta), 'utf-8')
  return { ts, imagePath, metaPath, meta }
}

export function incrementLastSpoolUnchanged(frame: SpoolFrame): boolean {
  if (!fs.existsSync(frame.metaPath)) return false
  try {
    frame.meta.unchangedCount += 1
    fs.writeFileSync(frame.metaPath, JSON.stringify(frame.meta), 'utf-8')
    return true
  } catch {
    return false
  }
}

export function listSpoolFrames(overrideRoot?: string): SpoolFrame[] {
  const root = getWitnessSpoolRoot(overrideRoot)
  if (!fs.existsSync(root)) return []
  const frames: SpoolFrame[] = []
  let dayEntries: fs.Dirent[]
  try {
    dayEntries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }

  for (const day of dayEntries) {
    if (!day.isDirectory()) continue
    const dayDir = path.join(root, day.name)
    let files: string[]
    try {
      files = fs.readdirSync(dayDir)
    } catch {
      continue
    }
    for (const file of files) {
      if (!file.endsWith('.json')) continue
      const metaPath = path.join(dayDir, file)
      const imagePath = metaPath.slice(0, -5) + '.jpg'
      if (!fs.existsSync(imagePath)) continue
      try {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as Partial<SpoolSidecar>
        if (typeof parsed.ts !== 'number' || !Number.isFinite(parsed.ts)) continue
        const meta: SpoolSidecar = {
          ts: parsed.ts,
          app: typeof parsed.app === 'string' ? parsed.app : '',
          title: typeof parsed.title === 'string' ? parsed.title : '',
          displayIds: Array.isArray(parsed.displayIds)
            ? parsed.displayIds.filter((s): s is string => typeof s === 'string')
            : [],
          unchangedCount:
            typeof parsed.unchangedCount === 'number' && Number.isFinite(parsed.unchangedCount)
              ? Math.max(0, Math.floor(parsed.unchangedCount))
              : 0,
        }
        frames.push({ ts: meta.ts, imagePath, metaPath, meta })
      } catch {
        // 损坏的 sidecar 跳过
      }
    }
  }
  return frames.sort((a, b) => a.ts - b.ts)
}

function tryRemoveEmptyDir(dir: string, stopAt: string): void {
  const resolvedDir = path.resolve(dir)
  const resolvedStop = path.resolve(stopAt)
  if (resolvedDir === resolvedStop) return
  try {
    if (fs.readdirSync(resolvedDir).length === 0) {
      fs.rmdirSync(resolvedDir)
    }
  } catch {
    // 忽略目录非空或已被删除
  }
}

export function deleteSpoolFrames(
  frames: readonly SpoolFrame[],
  overrideRoot?: string,
): number {
  const root = getWitnessSpoolRoot(overrideRoot)
  const touchedDirs = new Set<string>()
  let removed = 0
  for (const frame of frames) {
    let didDelete = false
    for (const file of [frame.imagePath, frame.metaPath]) {
      try {
        if (fs.existsSync(file)) {
          fs.unlinkSync(file)
          didDelete = true
        }
      } catch {
        // 忽略并发删除
      }
    }
    if (didDelete) removed++
    touchedDirs.add(path.dirname(frame.metaPath))
  }
  for (const dir of touchedDirs) {
    tryRemoveEmptyDir(dir, root)
  }
  return removed
}

export function pruneOldSpoolFrames(
  maxAgeMs: number,
  now = Date.now(),
  overrideRoot?: string,
): number {
  const cutoff = now - maxAgeMs
  const expired = listSpoolFrames(overrideRoot).filter((f) => f.ts < cutoff)
  if (expired.length === 0) return 0
  return deleteSpoolFrames(expired, overrideRoot)
}

export function capSpoolFrames(maxFrames: number, overrideRoot?: string): number {
  const cap = Math.max(1, Math.floor(maxFrames))
  const all = listSpoolFrames(overrideRoot)
  if (all.length <= cap) return 0
  const overflow = all.slice(0, all.length - cap)
  return deleteSpoolFrames(overflow, overrideRoot)
}
