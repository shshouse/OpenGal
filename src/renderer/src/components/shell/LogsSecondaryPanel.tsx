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
        className="flex h-12 shrink-0 items-center gap-1.5 border-b px-2.5"
      >
        <div className="relative min-w-0 flex-1" style={NO_DRAG}>
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索日志"
            aria-label="搜索日志"
            className="h-7 bg-background/70 pl-7 pr-6 text-xs"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清除搜索"
              className="absolute right-1 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
        {hasActiveFilter ? (
          <button
            type="button"
            onClick={resetFilters}
            title="重置筛选"
            aria-label="重置筛选"
            style={NO_DRAG}
            className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-background/70 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <RotateCcw className="size-3.5" />
          </button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-2">
        <section>
          <div className="mb-1 flex items-center justify-between px-2">
            <span className="text-xs font-medium text-muted-foreground">级别</span>
            {!allLevelsOn ? (
              <button
                type="button"
                onClick={selectAllLevels}
                className="text-xs text-brand hover:underline"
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
                    'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                    active
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground/60 hover:bg-accent/50 hover:text-muted-foreground',
                  )}
                >
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      active ? meta.dot : 'bg-muted-foreground/25',
                    )}
                  />
                  <span className="flex-1">{meta.label}</span>
                  <span className="tabular-nums text-muted-foreground">{counts[level]}</span>
                </button>
              )
            })}
          </div>
        </section>

        <section>
          <div className="mb-1 px-2 text-xs font-medium text-muted-foreground">来源</div>
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => setSource(ALL_SOURCES)}
              className={cn(
                'flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                source === ALL_SOURCES
                  ? 'bg-accent font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )}
            >
              <span>全部来源</span>
              <span className="tabular-nums text-muted-foreground">{entries.length}</span>
            </button>
            {sources.map(([name, count]) => (
              <button
                key={name}
                type="button"
                onClick={() => setSource(name)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                  source === name
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                )}
              >
                <span className="truncate">{name}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{count}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
