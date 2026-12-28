import { useState } from 'react'
import { Download, Eye, Package, ThumbsUp, User } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { MarketMod } from '@shared/types'
import { formatFileSize, formatNumber } from './format'

interface ModCardProps {
  mod: MarketMod
  onGet: (mod: MarketMod) => void
  onOpen: (mod: MarketMod) => void
}

export function ModCard({ mod, onGet, onOpen }: ModCardProps) {
  const [imageError, setImageError] = useState(false)

  const latestVersion =
    mod.versions?.find((v) => v.id === mod.latest_version_id) ??
    mod.versions?.find((v) => v.version === mod.latest_version && v.status === 'active') ??
    mod.versions?.find((v) => v.status === 'active')
  const fileSizeLabel = formatFileSize(latestVersion?.file_size)

  return (
    <article
      className="geist-surface group flex h-full cursor-pointer flex-col overflow-hidden transition-colors hover:border-foreground/30"
      onClick={() => onOpen(mod)}
    >
      <div className="geist-grid-bg relative h-44 overflow-hidden border-b border-border bg-sidebar">
        {mod.media?.thumbnail_url && !imageError ? (
          <img
            src={mod.media.thumbnail_url}
            alt={mod.title}
            loading="lazy"
            className="absolute inset-0 h-full w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
            onError={() => setImageError(true)}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-faint">
            <Package className="size-7" />
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col p-3.5">
        <h3 className="line-clamp-1 text-sm font-semibold text-foreground">{mod.title}</h3>

        <div className="mt-1.5 flex items-center gap-2.5 text-xs tabular-nums text-faint">
          <span className="flex items-center gap-1">
            <Eye className="size-3" />
            {formatNumber(mod.view_count ?? 0)}
          </span>
          <span className="flex items-center gap-1">
            <Download className="size-3" />
            {formatNumber(mod.download_count ?? 0)}
          </span>
          {(mod.like_count ?? 0) > 0 && (
            <span className="flex items-center gap-1">
              <ThumbsUp className="size-3" />
              {formatNumber(mod.like_count)}
            </span>
          )}
          <span className="ml-auto shrink-0 text-muted-foreground">{fileSizeLabel}</span>
        </div>

        <div className="mt-2 flex min-h-4 items-center gap-1.5">
          {mod.author?.avatar_url ? (
            <img src={mod.author.avatar_url} alt={mod.author.username || 'Author'} className="size-4 rounded-full" />
          ) : (
            <User className="size-3.5 text-faint" />
          )}
          {mod.source_info?.source_type === 'repost' && (
            <span className="text-xs text-faint">上传者</span>
          )}
          <span className="truncate text-xs text-muted-foreground">{mod.author?.username || '匿名'}</span>
          {mod.source_info?.source_type === 'original' && (
            <span className="inline-flex shrink-0 text-xs text-emerald-400">原创</span>
          )}
          {mod.source_info?.source_type === 'repost' && (
            <span className="inline-flex shrink-0 text-xs text-amber-400">转载</span>
          )}
        </div>

        <div className="mt-auto flex items-center justify-between gap-2 pt-3">
          <span className="max-w-[7rem] truncate rounded border border-border bg-secondary px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
            {mod.category?.name || '未分类'}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2.5 text-xs"
            onClick={(e) => {
              e.stopPropagation()
              onGet(mod)
            }}
          >
            <Download className="size-3" /> 获取
          </Button>
        </div>
      </div>
    </article>
  )
}
