import { parseExtractedMemoryCandidates } from '@shared/memory/extractionPrompt'
import { WITNESS_DIGEST_SYSTEM_PROMPT } from '@shared/witness/digestPrompt'
import { formatSessionDuration, formatWitnessTimeRange } from '@shared/witness/session'
import type { WitnessClosedSession, WitnessSessionState } from '@shared/witness/types'
import { getErrorMessage } from '@shared/app/errors'
import { logBus } from '../infra/logBus'
import { callLLM } from '../llm/client'
import { applyCandidates } from '../memory'
import {
  getRoleMeta,
  listRoomMessagesAfter,
  memoryDbReady,
  messagesInRange,
  saveChatMessages,
  setRoleMeta,
  visibleMessageText,
} from '../memory/db'

export const WITNESS_DIGEST_CURSOR_KEY = 'witness.digest.cursor'
const MIN_SESSION_DURATION_MS = 3 * 60_000
const MAX_DIGEST_INPUT_CHARS = 6_000
const ACTIVITY_LINE_RE = /^\[(?:\d{2}-\d{2}\s+)?(\d{2}:\d{2}–\d{2}:\d{2})\]\s*活动：(.+)$/

export function getWitnessDigestCursor(roleId: string): number {
  const raw = getRoleMeta(roleId, WITNESS_DIGEST_CURSOR_KEY)
  const parsed = raw ? Number(raw) : 0
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0
}

export function setWitnessDigestCursor(roleId: string, ts: number): void {
  const cur = getWitnessDigestCursor(roleId)
  const next = Math.max(cur, Math.floor(ts))
  setRoleMeta(roleId, WITNESS_DIGEST_CURSOR_KEY, String(next))
}

function buildTranscriptFromRows(
  rows: ReadonlyArray<{ content: string }>,
  charCap = MAX_DIGEST_INPUT_CHARS,
): string {
  const lines: string[] = []
  let used = 0
  for (const row of rows) {
    const text = visibleMessageText(row.content).replace(/\s*\[图片\]/g, '').trim()
    if (!text) continue
    if (used + text.length + 1 > charCap) break
    lines.push(text)
    used += text.length + 1
  }
  return lines.join('\n')
}

export async function digestClosedSession(
  roleIds: readonly string[],
  closed: WitnessClosedSession,
): Promise<void> {
  if (roleIds.length === 0) return
  const durationMs = closed.endTs - closed.startTs
  if (durationMs < MIN_SESSION_DURATION_MS) return

  await memoryDbReady()
  const rangeText = formatWitnessTimeRange(closed.startTs, closed.endTs)
  const durationText = formatSessionDuration(durationMs)
  const activityRowText = `[${rangeText}] 活动：${closed.activity}（${durationText}）`

  for (const roleId of roleIds) {
    saveChatMessages(roleId, [
      {
        role: 'observation',
        roomId: 'witness',
        kind: 'observation',
        ts: closed.endTs,
        content: activityRowText,
      },
    ])
  }

  const primaryRoleId = roleIds[0]!
  const rows = messagesInRange(
    primaryRoleId,
    Math.max(0, closed.startTs - 1_000),
    closed.endTs + 1_000,
    120,
    'witness',
  )
  const transcript = buildTranscriptFromRows(rows) || activityRowText

  try {
    const res = await callLLM({
      slot: 'sub',
      messages: [
        { role: 'system', content: WITNESS_DIGEST_SYSTEM_PROMPT },
        { role: 'user', content: transcript },
      ],
      overrides: { temperature: 0.2, maxTokens: 1200 },
    })
    const candidates = parseExtractedMemoryCandidates(res.content)
    const hasMemory = candidates.facts.length > 0 || candidates.stories.length > 0

    for (const roleId of roleIds) {
      if (hasMemory) {
        await applyCandidates(roleId, {
          ...candidates,
          evidence: { fromTs: closed.startTs, toTs: closed.endTs, roomId: 'witness' },
        })
      }
      setWitnessDigestCursor(roleId, closed.endTs)
    }
    logBus.info(
      'witness',
      `活动小结完成「${closed.activity}」（${durationText}），写入 ${roleIds.length} 个角色：facts=${candidates.facts.length} stories=${candidates.stories.length}`,
    )
  } catch (err) {
    logBus.warn('witness', `活动小结提炼失败（${closed.activity}）: ${getErrorMessage(err)}`)
  }
}

export async function replayPendingWitnessDigests(
  roleIds: readonly string[],
  gapMs: number,
  now = Date.now(),
): Promise<void> {
  if (roleIds.length === 0) return
  await memoryDbReady()
  const cutoff = now - gapMs

  for (const roleId of roleIds) {
    try {
      const cursor = getWitnessDigestCursor(roleId)
      const rows = listRoomMessagesAfter(roleId, 'witness', cursor, 200)
      const eligible = rows.filter((r) => r.ts <= cutoff)
      if (eligible.length === 0) continue

      const transcript = buildTranscriptFromRows(eligible)
      const fromTs = eligible[0]!.ts
      const toTs = eligible[eligible.length - 1]!.ts
      if (!transcript) {
        setWitnessDigestCursor(roleId, toTs)
        continue
      }

      const res = await callLLM({
        slot: 'sub',
        messages: [
          { role: 'system', content: WITNESS_DIGEST_SYSTEM_PROMPT },
          { role: 'user', content: transcript },
        ],
        overrides: { temperature: 0.2, maxTokens: 1200 },
      })
      const candidates = parseExtractedMemoryCandidates(res.content)
      if (candidates.facts.length > 0 || candidates.stories.length > 0) {
        await applyCandidates(roleId, {
          ...candidates,
          evidence: { fromTs, toTs, roomId: 'witness' },
        })
      }
      setWitnessDigestCursor(roleId, toTs)
    } catch (err) {
      logBus.warn('witness', `补提历史见证记录失败 (${roleId}): ${getErrorMessage(err)}`)
    }
  }
}

export function buildWitnessTodayLine(
  roleId: string,
  openSession: WitnessSessionState | null,
  now = Date.now(),
): string | undefined {
  const startOfDay = new Date(now)
  startOfDay.setHours(0, 0, 0, 0)
  const segments: string[] = []

  try {
    const rows = messagesInRange(roleId, startOfDay.getTime(), now, 100, 'witness')
    for (const row of rows) {
      const text = visibleMessageText(row.content).replace(/\s*\[图片\]/g, '').trim()
      const match = ACTIVITY_LINE_RE.exec(text)
      if (!match) continue
      const timeRange = match[1]!
      const activity = match[2]!.replace(/（约[^）]+）$/, '').trim()
      if (activity) segments.push(`${timeRange} ${activity}`)
    }
  } catch {
    // 角色库尚未就绪时跳过历史段
  }

  if (openSession?.activity) {
    const mins = Math.max(1, Math.round((now - openSession.startTs) / 60_000))
    segments.push(`现在：${openSession.activity}（已持续${mins}分钟）`)
  }

  if (segments.length === 0) return undefined
  return `今天你看到他：${segments.slice(-8).join('；')}`
}
