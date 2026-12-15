import { extractPlainMessageText, rawEstimateTextTokens } from '@core/context/cacheContext'
import type { ChatMessage, LLMUsage } from '@shared/types'
import { useLogsStore } from '@/features/logs/logsStore'

export interface ContextUsage {
  systemTokens: number
  memoryTokens: number
  historyTokens: number
  totalTokens: number
  maxTokens: number
  lastPromptTokens?: number
  lastCachedTokens?: number
}

export function messageText(m: ChatMessage): string {
  return extractPlainMessageText(m.content)
}

let tokenCalibration = 1
let lastUsageStats: { promptTokens: number; cachedTokens?: number } | null = null

export function getTokenCalibration(): number {
  return tokenCalibration
}

export function estimateTokens(text: string): number {
  return Math.ceil(rawEstimateTextTokens(text) * tokenCalibration)
}

export function recordPromptUsage(usage: LLMUsage, rawEstimate: number): void {
  lastUsageStats = {
    promptTokens: usage.promptTokens,
    ...(typeof usage.cachedTokens === 'number' ? { cachedTokens: usage.cachedTokens } : {}),
  }
  if (usage.promptTokens > 0 && rawEstimate > 0) {
    const ratio = usage.promptTokens / rawEstimate
    if (ratio >= 0.3 && ratio <= 3) {
      tokenCalibration = ratio
    }
  }
  const cachePart =
    typeof usage.cachedTokens === 'number' && usage.promptTokens > 0
      ? `，前缀复用 ${Math.round((usage.cachedTokens / usage.promptTokens) * 100)}% (${usage.cachedTokens}/${usage.promptTokens})`
      : ''
  useLogsStore
    .getState()
    .appendLocal('info', 'llm-worker', `用量统计 prompt=${usage.promptTokens}${cachePart}`)
}

export function calibratePromptTokens(actualPrompt: number | undefined, rawEstimate: number): void {
  if (!actualPrompt || actualPrompt <= 0) return
  recordPromptUsage({ promptTokens: actualPrompt }, rawEstimate)
}

export function promptRawTokens(messages: ChatMessage[]): number {
  return messages.reduce((sum, m) => sum + rawEstimateTextTokens(messageText(m)) + 8, 0)
}

export function computeContextUsage(
  systemContent: string,
  memoryBlock: string | undefined,
  history: ChatMessage[],
  maxTokens: number,
  summariesText: string | null,
): ContextUsage {
  const systemTokens = estimateTokens(systemContent)
  const memoryTokens = memoryBlock ? estimateTokens(memoryBlock) : 0
  const historyTokens =
    history.reduce((sum, m) => sum + estimateTokens(messageText(m)), 0) +
    (summariesText ? estimateTokens(summariesText) : 0)
  return {
    systemTokens,
    memoryTokens,
    historyTokens,
    totalTokens: systemTokens + memoryTokens + historyTokens,
    maxTokens,
    ...(lastUsageStats
      ? {
          lastPromptTokens: lastUsageStats.promptTokens,
          ...(typeof lastUsageStats.cachedTokens === 'number'
            ? { lastCachedTokens: lastUsageStats.cachedTokens }
            : {}),
        }
      : {}),
  }
}
