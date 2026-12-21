export interface ThreadEntry {
  role: string
  ts?: number | null
}

export interface ThreadSlot {
  divider: string | null
  continued: boolean
}

const GROUP_GAP_MS = 5 * 60_000
const DIVIDER_GAP_MS = 15 * 60_000

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function hasTs(ts: number | null | undefined): ts is number {
  return typeof ts === 'number' && Number.isFinite(ts)
}

function startOfDay(ts: number): number {
  const d = new Date(ts)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

export function formatClock(ts: number): string {
  const d = new Date(ts)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatDivider(ts: number, now = Date.now()): string {
  const d = new Date(ts)
  const clock = formatClock(ts)
  const today = startOfDay(now)
  if (ts >= today) return clock
  if (ts >= today - 24 * 60 * 60_000) return `昨天 ${clock}`
  const date = `${d.getMonth() + 1}月${d.getDate()}日 ${clock}`
  return d.getFullYear() === new Date(now).getFullYear() ? date : `${d.getFullYear()}年${date}`
}

export function layoutThread(entries: readonly ThreadEntry[], now = Date.now()): ThreadSlot[] {
  return entries.map((entry, index) => {
    const prev = entries[index - 1] ?? null
    const ts = entry.ts
    const prevTs = prev?.ts
    const longPause =
      hasTs(ts) && hasTs(prevTs) && (ts - prevTs > DIVIDER_GAP_MS || startOfDay(ts) !== startOfDay(prevTs))
    const divider = hasTs(ts) && (!prev || longPause) ? formatDivider(ts, now) : null
    const closeInTime = !hasTs(ts) || !hasTs(prevTs) || ts - prevTs <= GROUP_GAP_MS
    const continued = !divider && prev !== null && prev.role === entry.role && closeInTime
    return { divider, continued }
  })
}
