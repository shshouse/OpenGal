import * as React from 'react'
import { ChevronLeft, RefreshCw, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MainHeader } from '@/shell/MainHeader'
import { useMarketStore } from '@/features/market/marketStore'
import { useUIStateStore } from '@/shell/uiStateStore'
import { ModCard } from './ModCard'
import { ModDetail } from './ModDetail'
import type { MarketMod } from '@shared/types'

function formatCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}w`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

interface MarketPageProps {
  reserveWindowControls?: boolean
}

export function MarketPage({ reserveWindowControls = true }: MarketPageProps): React.JSX.Element {
  const data = useMarketStore((s) => s.data)
  const loading = useMarketStore((s) => s.loading)
  const error = useMarketStore((s) => s.error)
  const page = useMarketStore((s) => s.page)
  const sort = useMarketStore((s) => s.sort)
  const category = useMarketStore((s) => s.category)
  const selected = useMarketStore((s) => s.selected)
  const setPage = useMarketStore((s) => s.setPage)
  const setSelected = useMarketStore((s) => s.setSelected)
  const hydrateFromUIState = useMarketStore((s) => s.hydrateFromUIState)
  const fetchList = useMarketStore((s) => s.fetchList)

  const uiLoaded = useUIStateStore((s) => s.loaded)
  const saved = useUIStateStore((s) => s.state.market)
  const hydratedRef = React.useRef(false)

  React.useEffect(() => {
    if (!uiLoaded || hydratedRef.current) return
    hydratedRef.current = true
    hydrateFromUIState(saved)
  }, [uiLoaded, saved, hydrateFromUIState])

  React.useEffect(() => {
    void fetchList()
  }, [page, sort, category, fetchList])

  async function handleGet(mod: MarketMod, versionId?: string): Promise<void> {
    const version = versionId
      ? mod.versions?.find((v) => v.id === versionId)
      : (mod.versions?.find((v) => v.id === mod.latest_version_id) ??
        mod.versions?.find((v) => v.status === 'active'))
    await window.opengal.market.open(mod.mod_number, version?.id)
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.totalMods / (data.pageSize || 20))) : 1
  const activeCategoryName = category
    ? (data?.categories.find((c) => c.id === category)?.name ?? '分类')
    : '全部模组'

  if (selected) {
    return (
      <div className="flex h-full w-full flex-col bg-background">
        <MainHeader reserveWindowControls={reserveWindowControls}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSelected(null)}
            className="-ml-1.5 h-8 px-2 text-xs"
          >
            <ChevronLeft className="size-4" />
            返回
          </Button>
          <h1 className="truncate text-sm font-semibold tracking-tight">{selected.title}</h1>
        </MainHeader>
        <div className="min-h-0 flex-1 overflow-hidden">
          <ModDetail
            key={selected.id}
            mod={selected}
            hideBack
            onGet={(m, v) => void handleGet(m, v)}
            onBack={() => setSelected(null)}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full w-full flex-col bg-background">
      <MainHeader reserveWindowControls={reserveWindowControls}>
        <h1 className="truncate text-sm font-semibold tracking-tight">{activeCategoryName}</h1>
        <span className="truncate font-mono text-xs text-muted-foreground">
          {data ? `${data.game.name} · ${formatCount(data.totalMods)} 个模组` : ''}
        </span>
      </MainHeader>

      <div className="min-h-0 flex-1 overflow-auto p-5">
        {loading && (
          <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
            <RefreshCw className="mr-2 size-4 animate-spin" /> 加载中...
          </div>
        )}
        {!loading && error && (
          <div className="flex h-40 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
            <XCircle className="size-5 text-destructive" />
            {error}
            <Button size="sm" variant="outline" onClick={() => void fetchList()}>
              重试
            </Button>
          </div>
        )}
        {!loading && !error && data && (
          <>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 2xl:grid-cols-4">
              {data.mods.map((mod) => (
                <ModCard key={mod.id} mod={mod} onGet={(m) => void handleGet(m)} onOpen={setSelected} />
              ))}
            </div>

            {data.mods.length === 0 && (
              <div className="py-16 text-center text-sm text-muted-foreground">该分类下暂无模组</div>
            )}

            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-3 pt-4">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage(Math.max(1, page - 1))}
                >
                  <ChevronLeft className="size-4" />
                </Button>
                <span className="text-xs text-muted-foreground">
                  {page} / {totalPages}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages || loading}
                  onClick={() => setPage(page + 1)}
                >
                  <ChevronLeft className="size-4 rotate-180" />
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
