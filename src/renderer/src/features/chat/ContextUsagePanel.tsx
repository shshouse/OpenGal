import * as React from 'react'
import {
  computeRoleContextUsage,
  setGlobalContextWindow,
  subscribeContextUsage,
} from '@/features/chat/contextUsage'
import { useChatStore } from '@/features/chat/chatStore'
import { useRoleStore } from '@/features/role/roleStore'

interface Segment {
  label: string
  tokens: number
  swatchClass: string
}

interface UsageData {
  segments: Segment[]
  total: number
  max: number
  reusePercent?: number
  reusedTokens?: number
  promptTokens?: number
}

async function buildUsage(): Promise<UsageData | null> {
  const res = await window.opengal.config.get()
  const globalMax = res.data?.llm?.contextWindow ?? res.data?.llm?.maxTokens ?? 4096
  setGlobalContextWindow(globalMax)
  const card = useRoleStore.getState().getActive()
  if (!card) return null
  const [memRes, sumRes] = await Promise.all([
    window.opengal.memory.get(card.id).catch(() => null),
    window.opengal.chatHistory.summaries(card.id).catch(() => null),
  ])
  const summariesText =
    sumRes?.success && Array.isArray(sumRes.data) && sumRes.data.length > 0
      ? sumRes.data.map((s) => s.text).join('\n')
      : null
  const usage = computeRoleContextUsage(
    card,
    useChatStore.getState().messages,
    memRes?.data?.block ?? null,
    summariesText,
  )
  if (!usage) return null
  const { systemTokens, memoryTokens, historyTokens, totalTokens, maxTokens, lastPromptTokens, lastCachedTokens } =
    usage
  const hasReuse = typeof lastPromptTokens === 'number' && lastPromptTokens > 0 && typeof lastCachedTokens === 'number'
  return {
    segments: [
      { label: '系统提示词', tokens: systemTokens, swatchClass: 'bg-foreground' },
      { label: '记忆', tokens: memoryTokens, swatchClass: 'bg-muted-foreground' },
      { label: '对话历史', tokens: historyTokens, swatchClass: 'bg-faint' },
    ],
    total: totalTokens,
    max: maxTokens,
    ...(hasReuse
      ? {
          reusePercent: Math.round((lastCachedTokens / lastPromptTokens) * 100),
          reusedTokens: lastCachedTokens,
          promptTokens: lastPromptTokens,
        }
      : {}),
  }
}

function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

function formatPercent(part: number, max: number): string {
  if (max <= 0 || part <= 0) return '0%'
  const ratio = (part / max) * 100
  return ratio < 1 ? '<1%' : `${Math.min(100, Math.round(ratio))}%`
}

/** 菜单内展开时刷新一次，之后随消息和用量变化更新 */
export function ContextUsagePanel(): React.JSX.Element | null {
  const messagesLength = useChatStore((s) => s.messages.length)
  const activeId = useRoleStore((s) => s.activeId)
  const [data, setData] = React.useState<UsageData | null>(null)
  const [tick, setTick] = React.useState(0)

  React.useEffect(() => subscribeContextUsage(() => setTick((v) => v + 1)), [])

  React.useEffect(() => {
    let cancelled = false
    void buildUsage().then((next) => {
      if (!cancelled) setData(next)
    })
    return () => {
      cancelled = true
    }
  }, [messagesLength, activeId, tick])

  if (!data) return null
  const { segments, total, max } = data

  return (
    <div className="space-y-2 px-2.5 py-2 text-xs">
      <div className="flex items-baseline justify-between">
        <span className="text-muted-foreground">上下文占用</span>
        <span className="font-mono tabular-nums text-foreground">{formatPercent(total, max)}</span>
      </div>
      <div className="flex h-1.5 overflow-hidden rounded-full border border-border bg-secondary">
        {segments.map((seg) =>
          seg.tokens > 0 && max > 0 ? (
            <span
              key={seg.label}
              className={seg.swatchClass}
              style={{ width: `${Math.max(1.5, (seg.tokens / max) * 100)}%` }}
            />
          ) : null,
        )}
      </div>
      <div className="space-y-1">
        {segments.map((seg) => (
          <div key={seg.label} className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className={`size-1.5 rounded-full ${seg.swatchClass}`} />
              {seg.label}
            </span>
            <span className="font-mono tabular-nums text-muted-foreground">{formatTokens(seg.tokens)}</span>
          </div>
        ))}
      </div>
      <div className="flex justify-between font-mono text-[11px] text-faint">
        <span>总计</span>
        <span className="tabular-nums">
          {formatTokens(total)} / {formatTokens(max)}
        </span>
      </div>
      {data.reusePercent !== undefined && data.reusedTokens !== undefined && data.promptTokens !== undefined ? (
        <div className="flex justify-between font-mono text-[11px] text-online">
          <span>上轮前缀复用</span>
          <span className="tabular-nums">{data.reusePercent}%</span>
        </div>
      ) : null}
    </div>
  )
}
