import { extractPlainMessageText, rawEstimateTextTokens } from '@shared/dialogue/cacheContext'
import { buildSystemPrompt } from '@shared/role/prompt'
import type { ChatMessage, LLMUsage, RoleCardEntry } from '@shared/types'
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

let globalContextWindow = 1_048_576
let tokenCalibration = 1
const lastUsageByRole = new Map<string, { promptTokens: number; cachedTokens?: number }>()
const usageListeners = new Set<() => void>()

export function subscribeContextUsage(listener: () => void): () => void {
  usageListeners.add(listener)
  return () => {
    usageListeners.delete(listener)
  }
}

export function setGlobalContextWindow(tokens: number): void {
  if (Number.isFinite(tokens) && tokens > 0) {
    globalContextWindow = tokens
  }
}

export function getGlobalContextWindow(): number {
  return globalContextWindow
}

export function estimateTokens(text: string): number {
  return Math.ceil(rawEstimateTextTokens(text) * tokenCalibration)
}

export function recordPromptUsage(roleId: string, usage: LLMUsage, rawEstimate: number): void {
  lastUsageByRole.set(roleId, {
    promptTokens: usage.promptTokens,
    ...(typeof usage.cachedTokens === 'number' ? { cachedTokens: usage.cachedTokens } : {}),
  })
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
    .appendLocal('info', 'session', `用量统计 prompt=${usage.promptTokens}${cachePart}`)
  for (const listener of usageListeners) listener()
}

export function computeRoleContextUsage(
  card: RoleCardEntry | null,
  history: readonly ChatMessage[],
  memoryBlockText?: string | null,
  summariesText?: string | null,
): ContextUsage | null {
  if (!card) return null
  const maxTokens = card.llm?.contextWindow ?? globalContextWindow
  const staticSystem = buildSystemPrompt(
    card,
    card.staticCapabilities?.motions ?? [],
    undefined,
    true,
    card.staticCapabilities?.expressions?.length ? card.staticCapabilities.expressions : undefined,
    { omitDynamic: true },
  )
  const systemTokens = estimateTokens(staticSystem)
  const memoryTokens = memoryBlockText ? estimateTokens(memoryBlockText) : 0
  const historyTokens =
    history.reduce((sum, m) => sum + estimateTokens(extractPlainMessageText(m.content)), 0) +
    (summariesText ? estimateTokens(summariesText) : 0)
  const stats = lastUsageByRole.get(card.id)
  const estimatedTotal = systemTokens + memoryTokens + historyTokens
  const totalTokens =
    stats && stats.promptTokens > 0 ? Math.max(estimatedTotal, stats.promptTokens) : estimatedTotal
  return {
    systemTokens,
    memoryTokens,
    historyTokens,
    totalTokens,
    maxTokens,
    ...(stats
      ? {
          lastPromptTokens: stats.promptTokens,
          ...(typeof stats.cachedTokens === 'number' ? { lastCachedTokens: stats.cachedTokens } : {}),
        }
      : {}),
  }
}
