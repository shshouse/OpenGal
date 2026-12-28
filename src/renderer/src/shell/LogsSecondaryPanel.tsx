import * as React from 'react'
import { RotateCcw, Search, X } from 'lucide-react'
import { LOG_LEVELS } from '@shared/app/log'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import {
  ALL_SOURCES,
  LEVEL_META,
  LEVEL_ORDER,
  computeLogFilterStats,
  useLogsFilterStore,
} from '@/features/logs/logsFilterStore'
import { useLogsStore } from '@/features/logs/logsStore'
import { DRAG, NO_DRAG } from './drag'

export function LogsSecondaryPanel(): React.JSX.Element {
  const entries = useLogsStore((s) => s.entries)
  const levels = useLogsFilterStore((s) => s.levels)
  const source = useLogsFilterStore((s) => s.source)
  const query = useLogsFilterStore((s) => s.query)
  const toggleLevel = useLogsFilterStore((s) => s.toggleLevel)
  const selectAllLevels = useLogsFilterStore((s) => s.selectAllLevels)
  const setSource = useLogsFilterStore((s) => s.setSource)
  const setQuery = useLogsFilterStore((s) => s.setQuery)
  const resetFilters = useLogsFilterStore((s) => s.resetFilters)

  const { counts, sources } = React.useMemo(
    () => computeLogFilterStats(entries, levels, source, query),
    [entries, levels, source, query],
  )

  const allLevelsOn = levels.size === LOG_LEVELS.length
  const hasActiveFilter = !allLevelsOn || source !== ALL_SOURCES || query.trim().length > 0

  return (
    <div className="flex h-full flex-col">
      <div
        style={DRAG}
        className="flex h-12 shrink-0 items-center justify-between border-b border-border pl-3.5 pr-2.5"
      >
        <span className="text-[13px] font-semibold tracking-tight">运行日志</span>
        {hasActiveFilter ? (
          <button
            type="button"
            onClick={resetFilters}
            title="重置筛选"
            aria-label="重置筛选"
            style={NO_DRAG}
            className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
          >
            <RotateCcw className="size-3.5" />
          </button>
        ) : null}
      </div>

      <div className="shrink-0 px-2.5 pb-1.5 pt-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索日志"
            aria-label="搜索日志"
            className="h-8 pl-8 pr-7 text-xs"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清除搜索"
              className="absolute right-2 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 pb-3 pt-1.5">
        <section>
          <div className="mb-1.5 flex items-center justify-between px-2.5">
            <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-faint">级别</span>
            {!allLevelsOn ? (
              <button
                type="button"
                onClick={selectAllLevels}
                className="text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                全选
              </button>
            ) : null}
          </div>
          <div className="space-y-0.5">
            {LEVEL_ORDER.map((level) => {
              const meta = LEVEL_META[level]
              const active = levels.has(level)
              return (
                <button
                  key={level}
                  type="button"
                  onClick={() => toggleLevel(level)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-[13px] transition-colors',
                    active
                      ? 'border-border bg-accent/80 text-foreground shadow-surface'
                      : 'border-transparent text-faint hover:bg-secondary/75 hover:text-muted-foreground',
                  )}
                >
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      active ? meta.dot : 'bg-faint/40',
                    )}
                  />
                  <span className="flex-1">{meta.label}</span>
                  <span className="font-mono text-[11px] tabular-nums text-faint">{counts[level]}</span>
                </button>
              )
            })}
          </div>
        </section>

        <section>
          <div className="mb-1.5 px-2.5 font-mono text-[11px] font-medium uppercase tracking-wider text-faint">来源</div>
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => setSource(ALL_SOURCES)}
              className={cn(
                'flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-[13px] transition-colors',
                source === ALL_SOURCES
                  ? 'border-border bg-accent/80 font-medium text-foreground shadow-surface'
                  : 'border-transparent text-muted-foreground hover:bg-secondary/75 hover:text-foreground',
              )}
            >
              <span>全部来源</span>
              <span className="font-mono text-[11px] tabular-nums text-faint">{entries.length}</span>
            </button>
            {sources.map(([name, count]) => (
              <button
                key={name}
                type="button"
                onClick={() => setSource(name)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-[13px] transition-colors',
                  source === name
                    ? 'border-border bg-accent/80 font-medium text-foreground shadow-surface'
                    : 'border-transparent text-muted-foreground hover:bg-secondary/75 hover:text-foreground',
                )}
              >
                <span className="truncate font-mono text-xs">{name}</span>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-faint">{count}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
