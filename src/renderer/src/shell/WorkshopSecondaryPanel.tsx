import * as React from 'react'
import { Plus, Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { formatPreviewTime } from '@/features/chat/sessionPreview'
import { useWorkshopStore } from '@/features/workshop/workshopStore'
import { DRAG, NO_DRAG } from './drag'

export function WorkshopSecondaryPanel(): React.JSX.Element {
  const drafts = useWorkshopStore((s) => s.drafts)
  const activeDraftId = useWorkshopStore((s) => s.activeDraftId)
  const isCreatingNew = useWorkshopStore((s) => s.isCreatingNew)
  const query = useWorkshopStore((s) => s.query)
  const setQuery = useWorkshopStore((s) => s.setQuery)
  const selectDraft = useWorkshopStore((s) => s.selectDraft)
  const startNewDraft = useWorkshopStore((s) => s.startNewDraft)

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return drafts
    return drafts.filter((d) =>
      (d.displayName || d.name).toLowerCase().includes(needle) ||
      d.name.toLowerCase().includes(needle),
    )
  }, [drafts, query])

  return (
    <div className="flex h-full flex-col">
      <div style={DRAG} className="flex h-12 shrink-0 items-center justify-between pl-4 pr-2.5">
        <span className="text-[15px] font-semibold">模组工坊</span>
        <button
          type="button"
          onClick={startNewDraft}
          title="新建草稿"
          aria-label="新建草稿"
          style={NO_DRAG}
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors',
            isCreatingNew
              ? 'bg-secondary text-foreground'
              : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
          )}
        >
          <Plus className="size-4" />
        </button>
      </div>

      <div className="shrink-0 px-3 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索草稿"
            aria-label="搜索草稿"
            className="h-9 rounded-lg bg-secondary pl-9 text-[13px] ring-0 placeholder:text-faint focus-visible:ring-1 focus-visible:ring-white/15"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 pt-1">
        {isCreatingNew ? (
          <div className="mb-1 rounded-[10px] bg-secondary px-2.5 py-2.5 text-[13px] font-medium text-foreground">
            未保存的新草稿
          </div>
        ) : null}

        {filtered.length === 0 && !isCreatingNew ? (
          <div className="px-3 py-8 text-center text-xs text-muted-foreground">
            {drafts.length === 0 ? '暂无工坊草稿' : '没有匹配的草稿'}
          </div>
        ) : (
          <div className="space-y-0.5">
            {filtered.map((draft) => {
              const selected = !isCreatingNew && draft.draftId === activeDraftId
              return (
                <button
                  key={draft.draftId}
                  type="button"
                  onClick={() => selectDraft(draft.draftId)}
                  aria-current={selected ? 'true' : undefined}
                  className={cn(
                    'flex w-full flex-col gap-0.5 rounded-[10px] px-2.5 py-2.5 text-left transition-colors',
                    selected
                      ? 'bg-secondary text-foreground'
                      : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground',
                  )}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium text-foreground">
                      {draft.displayName || draft.name || '未命名草稿'}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-faint">
                      {formatPreviewTime(draft.updatedAt)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="truncate">{draft.name}</span>
                    <span className="shrink-0 uppercase text-faint">{draft.mode}</span>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
