import { useState } from 'react'
import { ChevronLeft, CircleCheck, Download, Eye, FileText, Layers, ThumbsUp, User, Package } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { MarketMod } from '@shared/types'
import { formatFileSize, formatNumber } from './format'

interface ModDetailProps {
  mod: MarketMod
  hideBack?: boolean
  onGet: (mod: MarketMod, versionId?: string) => void
  onBack: () => void
}





export function ModDetail({ mod, hideBack = false, onGet, onBack }: ModDetailProps) {
  const [tab, setTab] = useState<'desc' | 'versions'>('desc')
  const images =
    mod.media?.image_urls?.length
      ? mod.media.image_urls
      : mod.media?.thumbnail_url
        ? [mod.media.thumbnail_url]
        : []
  const [active, setActive] = useState(0)
  const [mainError, setMainError] = useState(false)

  const versions = mod.versions ?? []
  const latestVersion =
    versions.find((v) => v.id === mod.latest_version_id) ??
    versions.find((v) => v.version === mod.latest_version && v.status === 'active') ??
    versions.find((v) => v.status === 'active')

  const publishDate = latestVersion?.created_at
    ? new Date(latestVersion.created_at).toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : null

  const stats = [
    { icon: Download, value: formatNumber(mod.download_count ?? 0), label: '下载' },
    { icon: Eye, value: formatNumber(mod.view_count ?? 0), label: '浏览' },
    { icon: ThumbsUp, value: formatNumber(mod.like_count ?? 0), label: '点赞' },
  ]

  return (
    <div className="flex h-full w-full gap-5 overflow-auto bg-background p-5">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {!hideBack ? (
          <Button variant="ghost" size="sm" className="self-start gap-1" onClick={onBack}>
            <ChevronLeft className="size-4" />
            返回
          </Button>
        ) : null}

        <div className="geist-grid-bg flex items-center justify-center overflow-hidden rounded-lg border border-border bg-sidebar">
          {images[active] && !mainError ? (
            <img
              src={images[active]}
              alt={mod.title}
              className="max-h-[520px] w-full object-contain"
              onError={() => setMainError(true)}
            />
          ) : (
            <div className="flex h-72 items-center justify-center">
              <Package className="size-10 text-faint" />
            </div>
          )}
        </div>
        {images.length > 1 && (
          <div className="flex gap-2 overflow-auto pb-1">
            {images.map((src, i) => (
              <button
                key={src}
                type="button"
                onClick={() => {
                  setActive(i)
                  setMainError(false)
                }}
                className={cn(
                  'h-14 w-20 shrink-0 overflow-hidden rounded-lg bg-sidebar transition-opacity',
                  i === active ? 'ring-2 ring-foreground/70' : 'opacity-65 hover:opacity-100',
                )}
              >
                <img src={src} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-6 border-b border-border/50">
          {([
            { key: 'desc', icon: FileText, label: '描述' },
            { key: 'versions', icon: Layers, label: `版本（${versions.length}）` },
          ] as const).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={cn(
                'flex items-center gap-1.5 border-b-2 pb-2.5 text-sm transition-colors',
                tab === t.key
                  ? 'border-foreground font-medium text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              <t.icon className="size-4" />
              {t.label}
            </button>
          ))}
        </div>

        <div className="geist-surface p-6">
          {tab === 'desc' ? (
            mod.description ? (
              <div className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
                {mod.description}
              </div>
            ) : (
              <div className="py-10 text-center text-sm text-muted-foreground">暂无详细描述</div>
            )
          ) : (
            <div className="space-y-1">
              {versions.length === 0 && (
                <div className="py-10 text-center text-sm text-muted-foreground">暂无版本</div>
              )}
              {versions.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm hover:bg-accent/50"
                >
                  <span className="font-medium">v{v.version}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatFileSize(v.file_size)}
                  </span>
                  {v.created_at && (
                    <span className="text-xs text-muted-foreground">
                      {new Date(v.created_at).toLocaleDateString('zh-CN')}
                    </span>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-7 gap-1 text-xs"
                    onClick={() => onGet(mod, v.id)}
                  >
                    <Download className="size-3.5" />
                    获取
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <aside className="w-80 shrink-0">
        <div className="geist-surface space-y-5 p-5">
          <h2 className="text-xl font-bold leading-snug">{mod.title}</h2>

          <span className="inline-block rounded-md bg-secondary px-2.5 py-1 text-xs font-medium text-muted-foreground">
            {mod.game?.name || 'OpenGal'}
          </span>

          <div className="grid grid-cols-3 gap-2 border-y border-border/50 py-4">
            {stats.map((s) => (
              <div key={s.label} className="flex flex-col items-center gap-1">
                <s.icon className="size-4 text-muted-foreground" />
                <span className="text-base font-semibold tabular-nums">{s.value}</span>
                <span className="text-xs text-faint">{s.label}</span>
              </div>
            ))}
          </div>

          <Button className="h-10 w-full gap-2 text-sm" onClick={() => onGet(mod)}>
            <CircleCheck className="size-4" />
            一键安装
          </Button>

          <div className="space-y-2 border-t border-border/50 pt-4">
            <h4 className="text-xs font-medium text-muted-foreground">作者</h4>
            <div className="flex items-center gap-2.5">
              {mod.author?.avatar_url ? (
                <img src={mod.author.avatar_url} alt="" className="size-9 rounded-full" />
              ) : (
                <User className="size-7 text-muted-foreground" />
              )}
              <span className="text-sm font-medium">{mod.author?.username || '匿名'}</span>
              {mod.source_info?.source_type === 'original' && (
                <span className="text-xs text-emerald-400">原创</span>
              )}
              {mod.source_info?.source_type === 'repost' && (
                <span className="text-xs text-amber-400">转载</span>
              )}
            </div>
          </div>

          {publishDate && (
            <div className="flex items-center justify-between border-t border-border/50 pt-4 text-xs">
              <span className="text-muted-foreground">发布时间</span>
              <span className="tabular-nums">{publishDate}</span>
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}
