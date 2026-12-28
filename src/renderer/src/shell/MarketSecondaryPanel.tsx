import * as React from 'react'
import { RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useMarketStore } from '@/features/market/marketStore'
import { MARKET_SORTS } from './sections'
import { DRAG, NO_DRAG } from './drag'

export function MarketSecondaryPanel(): React.JSX.Element {
  const data = useMarketStore((s) => s.data)
  const loading = useMarketStore((s) => s.loading)
  const sort = useMarketStore((s) => s.sort)
  const category = useMarketStore((s) => s.category)
  const setSort = useMarketStore((s) => s.setSort)
  const setCategory = useMarketStore((s) => s.setCategory)
  const fetchList = useMarketStore((s) => s.fetchList)

  const categories = data?.categories ?? []

  return (
    <div className="flex h-full flex-col">
      <div
        style={DRAG}
        className="flex h-12 shrink-0 items-center justify-between border-b border-border pl-3.5 pr-2.5"
      >
        <span className="text-[13px] font-semibold tracking-tight">模组市场</span>
        <button
          type="button"
          onClick={() => void fetchList()}
          disabled={loading}
          title="刷新"
          aria-label="刷新模组市场"
          style={NO_DRAG}
          className="flex size-7 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 pb-3 pt-2.5">
        <section>
          <div className="mb-1.5 px-2.5 font-mono text-[11px] font-medium uppercase tracking-wider text-faint">排序</div>
          <div className="space-y-0.5">
            {MARKET_SORTS.map((item) => {
              const active = sort === item.value
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setSort(item.value)}
                  className={cn(
                    'flex w-full items-center rounded-md border px-2.5 py-1.5 text-left text-[13px] transition-colors',
                    active
                      ? 'border-border bg-accent/80 font-medium text-foreground shadow-surface'
                      : 'border-transparent text-muted-foreground hover:bg-secondary/75 hover:text-foreground',
                  )}
                >
                  {item.label}
                </button>
              )
            })}
          </div>
        </section>

        <section>
          <div className="mb-1.5 px-2.5 font-mono text-[11px] font-medium uppercase tracking-wider text-faint">分类</div>
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => setCategory(undefined)}
              className={cn(
                'flex w-full items-center rounded-md border px-2.5 py-1.5 text-left text-[13px] transition-colors',
                !category
                  ? 'border-border bg-accent/80 font-medium text-foreground shadow-surface'
                  : 'border-transparent text-muted-foreground hover:bg-secondary/75 hover:text-foreground',
              )}
            >
              全部
            </button>
            {categories.map((cat) => {
              const active = category === cat.id
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={cn(
                    'flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-[13px] transition-colors',
                    active
                      ? 'border-border bg-accent/80 font-medium text-foreground shadow-surface'
                      : 'border-transparent text-muted-foreground hover:bg-secondary/75 hover:text-foreground',
                  )}
                >
                  <span className="truncate">{cat.name}</span>
                </button>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
