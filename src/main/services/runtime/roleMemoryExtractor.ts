import {
  formatExtractionTranscript,
  MEMORY_EXTRACTION_SYSTEM_PROMPT,
  parseExtractedMemoryCandidates,
  type ExtractionTranscriptEntry,
} from '@shared/memory/extractionPrompt'
import { getErrorMessage } from '@shared/app/errors'
import { readConfig } from '../config/store'
import { logBus } from '../infra/logBus'
import { callLLM } from '../llm/client'
import { advanceCursor, applyCandidates, loadFacts, pendingFromArchive } from '../memory'

interface RoleBuffer {
  entries: ExtractionTranscriptEntry[]
  userTurnCount: number
  idleTimer: ReturnType<typeof setTimeout> | null
  busy: boolean
  pendingFlush: boolean
}

const MAX_BUFFER_ENTRIES = 500
const roleBuffers = new Map<string, RoleBuffer>()

function getOrCreateBuffer(roleId: string): RoleBuffer {
  let buf = roleBuffers.get(roleId)
  if (!buf) {
    buf = { entries: [], userTurnCount: 0, idleTimer: null, busy: false, pendingFlush: false }
    roleBuffers.set(roleId, buf)
  }
  return buf
}

function getMemoryTuning(): { batchTurns: number; idleMs: number } {
  const tuning = readConfig().memory
  return {
    batchTurns: Math.max(2, tuning?.batchTurns ?? 8),
    idleMs: Math.max(30_000, (tuning?.idleMinutes ?? 5) * 60_000),
  }
}

function armIdleTimer(roleId: string, buf: RoleBuffer): void {
  if (buf.idleTimer) clearTimeout(buf.idleTimer)
  const { idleMs } = getMemoryTuning()
  buf.idleTimer = setTimeout(() => {
    buf.idleTimer = null
    void flushRoleMemoryExtraction(roleId)
  }, idleMs)
}

async function buildSlotHint(roleId: string): Promise<string> {
  try {
    const facts = await loadFacts(roleId)
    const slots = [
      ...new Set(
        facts
          .filter((f) => f.attribute && f.status === 'active')
          .map((f) => `${f.subject ?? ''}·${f.attribute}`),
      ),
    ]
      .filter(Boolean)
      .slice(0, 60)
    if (slots.length === 0) return ''
    return `\n\n该角色已有的属性槽位（同一件事必须沿用这里的写法，不要换同义词）：\n${slots.join('、')}`
  } catch {
    return ''
  }
}

export async function flushRoleMemoryExtraction(roleId: string): Promise<void> {
  const buf = roleBuffers.get(roleId)
  if (!buf || buf.entries.length === 0) return
  if (buf.busy) {
    buf.pendingFlush = true
    return
  }
  if (buf.idleTimer) {
    clearTimeout(buf.idleTimer)
    buf.idleTimer = null
  }
  if (!buf.entries.some((e) => e.role === 'user')) {
    buf.entries = []
    buf.userTurnCount = 0
    return
  }

  const llmCfg = readConfig().llm
  if (!llmCfg.apiKey || !llmCfg.baseURL || !llmCfg.modelName) return

  const batch = buf.entries.splice(0, buf.entries.length)
  buf.userTurnCount = 0
  buf.busy = true
  let failed = false

  try {
    const system = MEMORY_EXTRACTION_SYSTEM_PROMPT + (await buildSlotHint(roleId))
    const res = await callLLM({
      slot: 'sub',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: formatExtractionTranscript(batch) },
      ],
      overrides: { temperature: 0.2, maxTokens: 1200 },
    })
    const candidates = parseExtractedMemoryCandidates(res.content)
    const fromTs = batch[0]!.at
    const toTs = batch[batch.length - 1]!.at
    if (candidates.facts.length > 0 || candidates.stories.length > 0) {
      const applied = await applyCandidates(roleId, {
        ...candidates,
        evidence: { fromTs, toTs },
      })
      logBus.info(
        'memory',
        `主进程提取记忆 (${roleId}): 新增事实=${applied.insertedFacts} 刷新事实=${applied.refreshedFacts} 新增故事=${applied.insertedStories}`,
      )
    }
    await advanceCursor(roleId, toTs)
  } catch (err) {
    failed = true
    // 提取失败时把本批放回头部等待下次重试，避免开关窗口或短暂断网丢失对话记忆
    buf.entries = [...batch, ...buf.entries].slice(-MAX_BUFFER_ENTRIES)
    logBus.warn('memory', `主进程记忆提取失败 (${roleId}): ${getErrorMessage(err)}`)
  } finally {
    buf.busy = false
    const hadPending = buf.pendingFlush
    buf.pendingFlush = false
    if (hadPending || buf.entries.length > 0) {
      const { batchTurns } = getMemoryTuning()
      if (!failed && buf.userTurnCount >= batchTurns) {
        void flushRoleMemoryExtraction(roleId)
      } else if (buf.entries.length > 0) {
        armIdleTimer(roleId, buf)
      }
    }
  }
}

export function recordRoleDialogueForMemory(
  roleId: string,
  entries: readonly ExtractionTranscriptEntry[],
): void {
  const clean = entries.filter((e) => e.text.trim().length > 0)
  if (clean.length === 0) return
  const buf = getOrCreateBuffer(roleId)
  for (const item of clean) {
    buf.entries.push({
      role: item.role,
      text: item.text.trim().slice(0, item.role === 'user' ? 600 : 400),
      at: item.at,
    })
    if (item.role === 'user') buf.userTurnCount++
  }
  if (buf.entries.length > MAX_BUFFER_ENTRIES) {
    buf.entries.splice(0, buf.entries.length - MAX_BUFFER_ENTRIES)
  }

  const { batchTurns } = getMemoryTuning()
  if (buf.idleTimer) clearTimeout(buf.idleTimer)
  if (buf.userTurnCount >= batchTurns) {
    void flushRoleMemoryExtraction(roleId)
    return
  }
  armIdleTimer(roleId, buf)
}

export async function replayPendingRoleMemories(roleId: string): Promise<void> {
  const MAX_ROUNDS = 5
  const BATCH_LIMIT = 60
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const pending = await pendingFromArchive(roleId, BATCH_LIMIT)
    const entries = pending.entries.filter((e) => e.at > pending.cursor)
    if (entries.length === 0) return
    const buf = getOrCreateBuffer(roleId)
    if (buf.idleTimer) {
      clearTimeout(buf.idleTimer)
      buf.idleTimer = null
    }
    for (const item of entries) {
      buf.entries.push({
        role: item.role,
        text: item.text.trim().slice(0, item.role === 'user' ? 600 : 400),
        at: item.at,
      })
      if (item.role === 'user') buf.userTurnCount++
    }
    await flushRoleMemoryExtraction(roleId)
    const after = await pendingFromArchive(roleId, 1)
    if (after.cursor <= pending.cursor) return
  }
}

export function shutdownAllRoleMemoryExtractors(): void {
  for (const [roleId, buf] of roleBuffers.entries()) {
    if (buf.idleTimer) {
      clearTimeout(buf.idleTimer)
      buf.idleTimer = null
    }
    if (buf.entries.length > 0) {
      void flushRoleMemoryExtraction(roleId)
    }
  }
}
