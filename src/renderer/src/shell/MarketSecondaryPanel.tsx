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
      <div style={DRAG} className="flex h-12 shrink-0 items-center justify-between pl-4 pr-2.5">
        <span className="text-[15px] font-semibold">模组市场</span>
        <button
          type="button"
          onClick={() => void fetchList()}
          disabled={loading}
          title="刷新"
          aria-label="刷新模组市场"
          style={NO_DRAG}
          className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-2 pb-3 pt-1">
        <section>
          <div className="mb-1.5 px-2.5 text-xs font-medium text-faint">排序</div>
          <div className="space-y-0.5">
            {MARKET_SORTS.map((item) => {
              const active = sort === item.value
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setSort(item.value)}
                  className={cn(
                    'flex w-full items-center rounded-[10px] px-2.5 py-2 text-left text-[13px] transition-colors',
                    active
                      ? 'bg-secondary font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground',
                  )}
                >
                  {item.label}
                </button>
              )
            })}
          </div>
        </section>

        <section>
          <div className="mb-1.5 px-2.5 text-xs font-medium text-faint">分类</div>
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => setCategory(undefined)}
              className={cn(
                'flex w-full items-center rounded-[10px] px-2.5 py-2 text-left text-[13px] transition-colors',
                !category
                  ? 'bg-secondary font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground',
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
                    'flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left text-[13px] transition-colors',
                    active
                      ? 'bg-secondary font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground',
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
