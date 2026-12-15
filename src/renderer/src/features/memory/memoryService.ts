import {
  formatExtractionTranscript,
  MEMORY_EXTRACTION_SYSTEM_PROMPT,
  parseExtractedMemoryCandidates,
} from '@core/memory/extractionPrompt'
import { pipelineBus } from '@/features/pipeline/pipelineBus'
import type { LLMDialogMessage, UserInputMessage } from '@shared/dialogue/messages'
import type { MemoryApplyPayload } from '@shared/types'
import { useRoleStore } from '@/features/role/roleStore'
import { useLogsStore } from '@/features/logs/logsStore'
import { setMemorySnapshot } from './snapshot'
import { CorpusBuffer, type CorpusEntry } from './corpusBuffer'
import { getErrorMessage } from '@shared/app/errors'

async function refreshSnapshot(roleId: string): Promise<void> {
  try {
    const res = await window.opengal.memory.get(roleId)
    setMemorySnapshot(roleId, res.data?.block ?? null)
  } catch {
    setMemorySnapshot(roleId, null)
  }
}

interface MemoryTuning {
  batchTurns: number
  idleMinutes: number
  fallbackHours: number
}

const DEFAULTS: MemoryTuning = { batchTurns: 8, idleMinutes: 5, fallbackHours: 12 }

const buffer = new CorpusBuffer(1000, (dropped) => {
  log('warn', `语料缓冲超过上限，已丢弃最旧 ${dropped} 条未提取对话`)
})
let extractBusySince = 0
const EXTRACT_LATCH_TTL_MS = 180_000
let lastSuccessAt = 0
let lastRoleId: string | null = null
let userTurns = 0
let idleTimer: ReturnType<typeof setTimeout> | null = null
let watchdogTimer: ReturnType<typeof setInterval> | null = null
let pruneTimer: ReturnType<typeof setInterval> | null = null
let offs: Array<() => void> = []

function log(level: 'info' | 'warn', msg: string): void {
  useLogsStore.getState().appendLocal(level, 'memory', msg)
}

function currentRoleId(): string {
  return useRoleStore.getState().getActive()?.id ?? 'default'
}

async function loadTuning(): Promise<MemoryTuning> {
  try {
    const res = await window.opengal.config.get()
    const m = res.data?.memory
    if (!m) return DEFAULTS
    return {
      batchTurns: m.batchTurns,
      idleMinutes: m.idleMinutes,
      fallbackHours: m.fallbackHours
    }
  } catch {
    return DEFAULTS
  }
}

function parseCandidates(raw: string): MemoryApplyPayload {
  return parseExtractedMemoryCandidates(raw)
}

function buildTranscript(entries: CorpusEntry[]): string {
  return formatExtractionTranscript(entries)
}

const EXTRACTION_SYSTEM_PROMPT = MEMORY_EXTRACTION_SYSTEM_PROMPT

async function slotHint(roleId: string): Promise<string> {
  try {
    const res = await window.opengal.memory.get(roleId)
    const slots = [...new Set((res.data?.facts ?? [])
      .filter((fact) => fact.attribute && fact.status === 'active')
      .map((fact) => `${fact.subject ?? ''}·${fact.attribute}`))]
      .filter(Boolean)
      .slice(0, 60)
    if (slots.length === 0) return ''
    return `\n\n这个角色已有的槽位（同一件事必须沿用这里的写法，不要换同义词）：\n${slots.join('、')}`
  } catch {
    return ''
  }
}

async function runExtract(force = false): Promise<void> {
  // 看门狗：闩锁带 TTL，防止上游 Promise 永不 settle 导致永久锁死
  if (extractBusySince && Date.now() - extractBusySince < EXTRACT_LATCH_TTL_MS) return
  if (extractBusySince) {
    log('warn', '记忆提取闩锁超时，强制复位')
  }
  const snapshot = buffer.snapshot()
  const groups = new Map<string, CorpusEntry[]>()
  for (const e of snapshot.entries) {
    if (e.role === 'user' && (e.source === 'plugin' || e.source === 'live')) continue
    const list = groups.get(e.roleId) ?? []
    list.push(e)
    groups.set(e.roleId, list)
  }
  if (groups.size === 0) return
  if (!force) {
    const current = currentRoleId()
    const currentGroup = groups.get(current) ?? []
    const userTurns = currentGroup.filter((e) => e.role === 'user').length
    if (userTurns === 0 && groups.size === 1) return
  }

  // 闩锁在早退之后上锁，避免空跑路径泄漏闩锁
  extractBusySince = Date.now()
  try {
    for (const [roleId, entries] of groups) {
      if (!entries.some((e) => e.role === 'user')) continue
      const system = EXTRACTION_SYSTEM_PROMPT + await slotHint(roleId)
      const res = await window.opengal.llm.chat({
        slot: 'sub',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: buildTranscript(entries) }
        ]
      })
      if (!res.success || !res.data?.content) {
        log('warn', `提取失败（${roleId}）：${res.error ?? '空回复'}，语料保留`)
        continue
      }
      let candidates: MemoryApplyPayload
      try {
        candidates = parseCandidates(res.data.content)
      } catch (err) {
        log('warn', `提取输出无法解析（${roleId}），语料保留：${getErrorMessage(err)}`)
        continue
      }
      candidates.evidence = {
        fromTs: Math.min(...entries.map((e) => e.at)),
        toTs: Math.max(...entries.map((e) => e.at)),
      }
      const applied = await window.opengal.memory.apply(roleId, candidates)
      if (!applied.success || !applied.data) {
        log('warn', `记忆入库失败（${roleId}）：${applied.error ?? '未知错误'}，语料保留`)
        continue
      }
      const r = applied.data
      buffer.dropExtracted(roleId, snapshot.maxSeq)
      const newest = Math.max(...entries.map((e) => e.at))
      await window.opengal.memory.advanceCursor(roleId, newest)
      lastSuccessAt = Date.now()
      await refreshSnapshot(roleId)
      log(
        'info',
        `回想完成（${roleId}）：新记 ${r.insertedFacts} 条事实 / ${r.insertedStories} 条故事，确认 ${r.refreshedFacts} 条事实 / ${r.refreshedStories} 条故事`
      )
    }
  } finally {
    extractBusySince = 0
  }
}

function scheduleIdle(minutes: number): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    void runExtract()
  }, minutes * 60_000)
}

const SEED_BATCH = 60
const SEED_ROUNDS = 5

let seedBusy = false

// 原文已经在库里，游标也在库里：启动时把没提取过的部分续上，崩溃也不丢
async function seedFromArchive(roleId: string): Promise<void> {
  if (seedBusy) return
  seedBusy = true
  try {
    await seedLoop(roleId)
  } finally {
    seedBusy = false
  }
}

async function seedLoop(roleId: string): Promise<void> {
  for (let round = 0; round < SEED_ROUNDS; round++) {
    let cursor = 0
    let entries: Array<{ role: 'user' | 'assistant', text: string, at: number }> = []
    try {
      const res = await window.opengal.memory.pending(roleId, SEED_BATCH)
      if (!res.success || !res.data) return
      cursor = res.data.cursor
      entries = res.data.entries.filter((e) => e.at > cursor)
    } catch (err) {
      log('warn', `补记失败：${getErrorMessage(err)}`)
      return
    }
    if (entries.length === 0) return
    for (const entry of entries) {
      buffer.push({ roleId, role: entry.role, text: entry.text, at: entry.at, source: 'archive' })
    }
    log('info', `补记：从历史带回 ${entries.length} 条未提取的对话`)
    await runExtract(true)
    try {
      const after = await window.opengal.memory.pending(roleId, 1)
      const nextCursor = after.data?.cursor ?? cursor
      if (nextCursor <= cursor) return
    } catch {
      return
    }
  }
  try {
    const tail = await window.opengal.memory.pending(roleId, 1)
    if (tail.success && tail.data && tail.data.entries.length > 0) {
      log('info', '还有未补记的对话，下次启动继续')
    }
  } catch {
    /* ignore */
  }
}

export async function rebuildMemoryIndex(roleId: string): Promise<void> {
  const res = await window.opengal.memory.rebuild(roleId)
  if (!res.success || !res.data) {
    if (!res.error?.includes('已取消')) log('warn', `重建失败：${res.error ?? '未知错误'}`)
    return
  }
  log('info', `已清空抽取层（事实 ${res.data.facts} / 经历 ${res.data.stories}），开始按原文重放`)
  setMemorySnapshot(roleId, null)
  await seedFromArchive(roleId)
}

export function startMemoryService(): () => void {
  if (offs.length > 0) return () => {}
  const offInput = pipelineBus.on('user:input', (input: UserInputMessage) => {
    const roleId = currentRoleId()
    if (lastRoleId && roleId !== lastRoleId) {
      void runExtract(true)
      void refreshSnapshot(roleId)
      void seedFromArchive(roleId)
    }
    lastRoleId = roleId
    buffer.push({
      roleId,
      role: 'user',
      text: input.text.slice(0, 500),
      source: input.source,
      at: Date.now()
    })
    userTurns++
    void loadTuning().then((tuning) => {
      if (userTurns >= tuning.batchTurns) {
        userTurns = 0
        void runExtract()
      } else {
        scheduleIdle(tuning.idleMinutes)
      }
    })
  })
  const offDialog = pipelineBus.on('llm:dialog', (msg: LLMDialogMessage) => {
    buffer.push({
      roleId: currentRoleId(),
      role: 'assistant',
      text: msg.text.slice(0, 300),
      at: Date.now()
    })
  })
  watchdogTimer = setInterval(
    () => {
      void loadTuning().then((tuning) => {
        const hasPending = buffer.hasPendingUser()
        const overdue = Date.now() - lastSuccessAt > tuning.fallbackHours * 3_600_000
        if (hasPending && (overdue || lastSuccessAt === 0)) {
          if (lastSuccessAt === 0 && buffer.size() > 0) return
          void runExtract(true)
        }
      })
    },
    10 * 60_000
  )
  pruneTimer = setInterval(() => {
    const roleId = currentRoleId()
    void window.opengal.memory
      .prune(roleId)
      .then((res) => {
        if (res.success && res.data && res.data.archived > 0) {
          log('info', `记忆归档（${roleId}）：${res.data.archived} 条超出上限，已归档`)
          void refreshSnapshot(roleId)
        }
      })
      .catch(() => {})
  }, 60 * 60_000)
  void refreshSnapshot(currentRoleId())
  void seedFromArchive(currentRoleId())
  offs = [offInput, offDialog]
  return () => {
    for (const off of offs) off()
    offs = []
    if (idleTimer) clearTimeout(idleTimer)
    if (watchdogTimer) clearInterval(watchdogTimer)
    if (pruneTimer) clearInterval(pruneTimer)
  }
}
