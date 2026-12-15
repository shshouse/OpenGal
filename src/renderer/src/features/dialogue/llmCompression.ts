import {
  BLOCK_PROTECT_HEAD_MESSAGES,
  formatSummariesBlock,
  planBlockCompaction,
} from '@core/context/cacheContext'
import type { ChatMessage } from '@shared/types'
import { useChatStore } from '@/features/chat/chatStore'
import { useLogsStore } from '@/features/logs/logsStore'
import { estimateTokens, getTokenCalibration } from './llmContext'

const MAX_SUMMARY_FAILURES = 3
let summaryFailures = 0
let cachedSummaryTexts: string[] = []

export async function loadSummaryTexts(roleId: string): Promise<string[]> {
  const res = await window.opengal.chatHistory.summaries(roleId)
  const rows = res.success && res.data ? res.data : []
  cachedSummaryTexts = rows.map((r) => r.text.trim()).filter(Boolean)
  return cachedSummaryTexts
}

export function getCachedSummariesText(): string | null {
  return formatSummariesBlock(cachedSummaryTexts)
}

export interface CompactedSessionPrefix {
  summaryTexts: string[]
  history: ChatMessage[]
}

/**
 * 台阶式块归档压缩：
 * 1. 平时绝不逐条丢弃历史消息，保证前缀恒定复用；
 * 2. 达到 80% 高水位时，一次性将前段连续块独立归纳为一段新摘要（不把旧摘要套娃重写），压回 45% 水位。
 */
export async function compactHistoryByStep(
  roleId: string,
  history: ChatMessage[],
  turnBudget: number,
  systemTokens: number,
  stale: () => boolean,
): Promise<CompactedSessionPrefix> {
  const summaryTexts = await loadSummaryTexts(roleId)
  if (stale()) return { summaryTexts, history }

  const summaryBlock = formatSummariesBlock(summaryTexts)
  const summaryTokens = summaryBlock ? estimateTokens(summaryBlock) : 0
  const protectHead = summaryTexts.length === 0 ? Math.min(BLOCK_PROTECT_HEAD_MESSAGES, history.length) : 0

  const plan = planBlockCompaction({
    history,
    turnBudget,
    staticPrefixTokens: systemTokens + summaryTokens,
    calibration: getTokenCalibration(),
    protectHead,
  })
  if (!plan) {
    return { summaryTexts, history }
  }

  const res = await window.opengal.llm.chat({
    slot: 'sub',
    messages: plan.chunkSummaryPrompt,
  })

  if (stale()) return { summaryTexts, history }
  if (!res.success || !res.data?.content?.trim()) {
    summaryFailures++
    useLogsStore
      .getState()
      .appendLocal('warn', 'llm-worker', `分段归档摘要失败（连续 ${summaryFailures} 次），跳过本轮`)
    if (summaryFailures >= MAX_SUMMARY_FAILURES) {
      return { summaryTexts, history: plan.remainingHistory }
    }
    return { summaryTexts, history }
  }
  summaryFailures = 0

  const newSegmentText = res.data.content.trim()
  const ids = plan.chunkToSummarize
    .map((m) => m.dbId)
    .filter((id): id is number => typeof id === 'number')
  const fromId = ids[0]
  const toId = ids[ids.length - 1]
  if (typeof fromId !== 'number' || typeof toId !== 'number') {
    useLogsStore.getState().appendLocal('warn', 'llm-worker', '待归档块缺少数据库编号，跳过本轮归档')
    return { summaryTexts, history }
  }

  const timestamps = plan.chunkToSummarize
    .map((m) => m.ts)
    .filter((t): t is number => typeof t === 'number' && Number.isFinite(t))
  const startTs = timestamps[0] ?? Date.now()
  const endTs = timestamps[timestamps.length - 1] ?? startTs

  const committed = await window.opengal.chatHistory.commitCompression(roleId, fromId, toId, {
    start_ts: startTs,
    end_ts: endTs,
    text: newSegmentText,
    message_count: plan.chunkToSummarize.length,
  })
  if (!committed?.success || !committed.data || committed.data.archived === 0) {
    return { summaryTexts, history }
  }
  if (stale()) return { summaryTexts, history }

  useChatStore.getState().dropFront(plan.chunkToSummarize.length, protectHead)
  const nextSummaries = [...summaryTexts, newSegmentText]
  cachedSummaryTexts = nextSummaries

  useLogsStore.getState().appendLocal(
    'info',
    'llm-worker',
    `台阶式块归档: ${plan.chunkToSummarize.length} 条消息已归档，新增摘要段 ${estimateTokens(newSegmentText)} tokens`,
  )

  return {
    summaryTexts: nextSummaries,
    history: plan.remainingHistory,
  }
}
