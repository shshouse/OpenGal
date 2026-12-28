import type { WitnessClosedSession, WitnessJudgeResult, WitnessSessionState } from './types'

const PUNCT_AND_SPACE = /[\s，。？！、,.?!;；:：""''「」『』《》〈〉（）()[\]【】\-—~～·_]/g
const MAX_SESSION_SUMMARIES = 6

export function normalizeActivity(text: string): string {
  return text.replace(PUNCT_AND_SPACE, '').toLowerCase()
}

export function isSameActivity(a: string, b: string): boolean {
  const left = normalizeActivity(a)
  const right = normalizeActivity(b)
  if (!left || !right) return false
  return left === right || left.includes(right) || right.includes(left)
}

function appendSummary(list: readonly string[], summary: string): string[] {
  const clean = summary.trim()
  if (!clean) return [...list]
  return [...list, clean].slice(-MAX_SESSION_SUMMARIES)
}

function startSession(result: WitnessJudgeResult, now: number): WitnessSessionState | null {
  const activity = result.activity.trim()
  if (!result.present || !activity) return null
  return {
    activity,
    startTs: now,
    lastPresentTs: now,
    summaries: appendSummary([], result.summary),
  }
}

export function advanceSession(
  state: WitnessSessionState | null,
  result: WitnessJudgeResult,
  now: number,
  gapMs: number,
): { state: WitnessSessionState | null; closed?: WitnessClosedSession } {
  if (!state) {
    return { state: startSession(result, now) }
  }

  if (now - state.lastPresentTs >= gapMs) {
    const closed: WitnessClosedSession = {
      activity: state.activity,
      startTs: state.startTs,
      endTs: state.lastPresentTs,
      summaries: [...state.summaries],
    }
    return { state: startSession(result, now), closed }
  }

  if (!result.present) {
    return { state }
  }

  const nextActivity = result.activity.trim()
  if (!nextActivity) {
    return {
      state: {
        ...state,
        lastPresentTs: now,
        summaries: appendSummary(state.summaries, result.summary),
      },
    }
  }

  if (isSameActivity(state.activity, nextActivity)) {
    return {
      state: {
        activity: nextActivity.length > state.activity.length ? nextActivity : state.activity,
        startTs: state.startTs,
        lastPresentTs: now,
        summaries: appendSummary(state.summaries, result.summary),
      },
    }
  }

  const closed: WitnessClosedSession = {
    activity: state.activity,
    startTs: state.startTs,
    endTs: state.lastPresentTs,
    summaries: [...state.summaries],
  }
  return { state: startSession(result, now), closed }
}

export function formatWitnessTimestamp(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatWitnessTimeRange(startTs: number, endTs: number): string {
  const s = new Date(startTs)
  const e = new Date(endTs)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(s.getMonth() + 1)}-${pad(s.getDate())} ${pad(s.getHours())}:${pad(s.getMinutes())}–${pad(e.getHours())}:${pad(e.getMinutes())}`
}

export function formatSessionDuration(durationMs: number): string {
  const totalMin = Math.max(1, Math.round(durationMs / 60_000))
  const hours = Math.floor(totalMin / 60)
  const mins = totalMin % 60
  if (hours > 0 && mins > 0) return `约${hours}小时${mins}分`
  if (hours > 0) return `约${hours}小时`
  return `约${mins}分`
}
