import * as React from 'react'
import {
  ArrowUp,
  ChevronRight,
  Copy,
  Download,
  FolderOpen,
  Search,
  ScrollText,
  Trash2,
  X
} from 'lucide-react'
import { MainHeader } from '@/shell/MainHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import {
  ALL_SOURCES,
  LEVEL_META,
  LEVEL_ORDER,
  computeLogFilterStats,
  useLogsFilterStore,
} from '@/features/logs/logsFilterStore'
import { useLogsStore } from '@/features/logs/logsStore'
import { LOG_LEVELS, formatLogTimestamp, type LogEntry } from '@shared/app/log'
import { getErrorMessage } from '@shared/app/errors'
import { useUIStateStore } from '@/shell/uiStateStore'

const PAGE_SIZE = 300

interface Props {
  onClose?: () => void
  embedded?: boolean
  reserveWindowControls?: boolean
}

export function LogsPanel({
  onClose,
  embedded = false,
  reserveWindowControls = true,
}: Props): React.JSX.Element {
  const entries = useLogsStore((s) => s.entries)
  const hydrate = useLogsStore((s) => s.hydrate)
  const uiLoaded = useUIStateStore((s) => s.loaded)
  const saved = useUIStateStore((s) => s.state.logs)

  const levels = useLogsFilterStore((s) => s.levels)
  const source = useLogsFilterStore((s) => s.source)
  const query = useLogsFilterStore((s) => s.query)
  const following = useLogsFilterStore((s) => s.following)
  const hydrateFilter = useLogsFilterStore((s) => s.hydrateFromUIState)
  const toggleLevel = useLogsFilterStore((s) => s.toggleLevel)
  const selectAllLevels = useLogsFilterStore((s) => s.selectAllLevels)
  const onlyErrorLevel = useLogsFilterStore((s) => s.onlyErrorLevel)
  const setSource = useLogsFilterStore((s) => s.setSource)
  const setQuery = useLogsFilterStore((s) => s.setQuery)
  const setFollowingState = useLogsFilterStore((s) => s.setFollowing)
  const resetFilters = useLogsFilterStore((s) => s.resetFilters)

  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set())
  const [shown, setShown] = React.useState(PAGE_SIZE)
  const [unseen, setUnseen] = React.useState(0)
  const [flash, setFlash] = React.useState<string | null>(null)
  const [confirmClear, setConfirmClear] = React.useState(false)

  React.useEffect(() => {
    if (uiLoaded && saved) hydrateFilter(saved)
  }, [uiLoaded, saved, hydrateFilter])

  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const followingRef = React.useRef(true)
  const flashTimer = React.useRef<number | undefined>(undefined)

  // 进入页面时重新拉一次主进程缓冲，避免只在启动时取过、之后一直空白
  React.useEffect(() => {
    void hydrate()
  }, [hydrate])

  React.useEffect(() => () => window.clearTimeout(flashTimer.current), [])

  React.useEffect(() => {
    if (!confirmClear) return
    const timer = window.setTimeout(() => setConfirmClear(false), 4000)
    return () => window.clearTimeout(timer)
  }, [confirmClear])

  function flashFor(message: string): void {
    setFlash(message)
    window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlash(null), 1800)
  }

  const setFollow = React.useCallback(
    (next: boolean) => {
      followingRef.current = next
      setFollowingState(next)
      if (next) setUnseen(0)
    },
    [setFollowingState],
  )

  const { counts, filtered, sources } = React.useMemo(
    () => computeLogFilterStats(entries, levels, source, query),
    [entries, levels, source, query],
  )
  const visible = React.useMemo(() => filtered.slice(0, shown), [filtered, shown])

  // 来源被清空后不要停留在空筛选上
  React.useEffect(() => {
    if (source !== ALL_SOURCES && !sources.some(([name]) => name === source)) {
      setSource(ALL_SOURCES)
    }
  }, [source, sources, setSource])

  const levelsKey = LEVEL_ORDER.filter((l) => levels.has(l)).join(',')

  // 筛选条件变化：回到顶部重新看
  React.useEffect(() => {
    setShown(PAGE_SIZE)
    const el = scrollRef.current
    if (el) el.scrollTop = 0
    setFollow(true)
  }, [levelsKey, source, query, setFollow])

  // 新日志到达：跟随状态下钉在顶部，否则只累计未读数
  const newestId = entries[entries.length - 1]?.id ?? null
  const prevNewestId = React.useRef<string | null>(newestId)
  React.useEffect(() => {
    if (newestId === prevNewestId.current) return
    prevNewestId.current = newestId
    if (!newestId) return
    if (followingRef.current) {
      const el = scrollRef.current
      if (el) el.scrollTop = 0
    } else {
      setUnseen((n) => n + 1)
    }
  }, [newestId])

  const handleScroll = React.useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const atTop = el.scrollTop <= 4
    if (atTop !== followingRef.current) setFollow(atTop)
  }, [setFollow])

  function toggleExpanded(id: string): void {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function handleCopy(): Promise<void> {
    if (filtered.length === 0) {
      flashFor('没有可复制的内容')
      return
    }
    try {
      await navigator.clipboard.writeText(filtered.map(formatEntry).join('\n'))
      flashFor(`已复制 ${filtered.length} 条`)
    } catch {
      flashFor('复制失败，请检查剪贴板权限')
    }
  }

  async function handleExport(): Promise<void> {
    if (filtered.length === 0) {
      flashFor('没有可导出的内容')
      return
    }
    try {
      const res = await window.opengal.logs.export(filtered.map(formatEntry).join('\n'))
      if (!res.success) flashFor(res.error ?? '导出失败')
      else if (res.data) flashFor('已导出日志文件')
    } catch (error) {
      flashFor(`导出失败：${getErrorMessage(error)}`)
    }
  }

  async function handleReveal(): Promise<void> {
    try {
      const res = await window.opengal.logs.reveal()
      if (!res.success) flashFor(res.error ?? '打开日志目录失败')
    } catch (error) {
      flashFor(`打开日志目录失败：${getErrorMessage(error)}`)
    }
  }

  async function handleClear(): Promise<void> {
    setConfirmClear(false)
    try {
      await window.opengal.logs.clear()
      useLogsStore.getState().clear()
      setExpanded(new Set())
      flashFor('已清空当前日志（磁盘文件保留）')
    } catch (error) {
      flashFor(`清空失败：${getErrorMessage(error)}`)
    }
  }

  function jumpToLatest(): void {
    const el = scrollRef.current
    if (el) el.scrollTop = 0
    setFollow(true)
  }

  const errorCount = counts.error
  const emptyAll = entries.length === 0
  const allLevelsOn = levels.size === LOG_LEVELS.length

  const headerActions = (
    <div className="flex items-center gap-0.5">
      <HeaderButton icon={Copy} label="复制" iconOnly={embedded} onClick={() => void handleCopy()} />
      <HeaderButton icon={Download} label="导出" iconOnly={embedded} onClick={() => void handleExport()} />
      <HeaderButton icon={FolderOpen} label="日志目录" iconOnly={embedded} onClick={() => void handleReveal()} />
      <button
        type="button"
        title={confirmClear ? '再点一次清空当前日志' : '清空当前日志（磁盘文件保留）'}
        onClick={() => {
          if (confirmClear) void handleClear()
          else setConfirmClear(true)
        }}
        className={cn(
          'flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs transition-colors',
          confirmClear
            ? 'bg-red-500/15 text-red-400 hover:bg-red-500/25'
            : 'text-muted-foreground hover:bg-secondary hover:text-red-400',
        )}
      >
        <Trash2 className="size-3.5" />
        {confirmClear && !embedded ? '确认清空' : !embedded ? '清空' : null}
      </button>
      {onClose ? (
        <button
          type="button"
          title="关闭"
          aria-label="关闭"
          onClick={onClose}
          className="ml-1 flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      ) : null}
    </div>
  )

  return (
    <div className="flex h-full w-full flex-col bg-background">
      {embedded ? (
        <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-4 py-2">
          <span className="text-sm font-semibold">运行日志</span>
          <span className="text-xs tabular-nums text-muted-foreground">
            {flash ??
              (filtered.length !== entries.length
                ? `命中 ${filtered.length} / 共 ${entries.length}`
                : `${entries.length} 条`)}
          </span>
          {errorCount > 0 && !flash ? (
            <button
              type="button"
              onClick={onlyErrorLevel}
              className="rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs text-red-400 transition-colors hover:bg-red-500/20"
              title="只看错误"
            >
              {errorCount} 个错误
            </button>
          ) : null}
          <div className="ml-auto">{headerActions}</div>
        </header>
      ) : (
        <MainHeader reserveWindowControls={reserveWindowControls} actions={headerActions}>
          <h1 className="text-sm font-semibold tracking-tight">运行日志</h1>
          <span className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            {flash ??
              (filtered.length !== entries.length
                ? `${filtered.length} / ${entries.length}`
                : `${entries.length} 条`)}
          </span>
          {errorCount > 0 && !flash ? (
            <button
              type="button"
              onClick={onlyErrorLevel}
              className="rounded-full border border-destructive/35 bg-destructive/10 px-2.5 py-0.5 font-mono text-[11px] text-destructive transition-colors hover:bg-destructive/20"
              title="只看错误"
            >
              {errorCount} 个错误
            </button>
          ) : null}
        </MainHeader>
      )}

      {embedded ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-4 py-2">
          <button
            type="button"
            onClick={selectAllLevels}
            className={cn(
              'h-6 rounded px-2 text-xs transition-colors',
              allLevelsOn
                ? 'bg-accent text-foreground'
                : 'text-muted-foreground/60 hover:bg-accent/50 hover:text-muted-foreground',
            )}
          >
            全部
          </button>
          {LEVEL_ORDER.map((level) => {
            const meta = LEVEL_META[level]
            const active = levels.has(level)
            return (
              <button
                key={level}
                type="button"
                onClick={() => toggleLevel(level)}
                className={cn(
                  'flex h-6 items-center gap-1.5 rounded px-2 text-xs transition-colors',
                  active
                    ? 'bg-accent text-foreground'
                    : 'text-muted-foreground/50 hover:bg-accent/50 hover:text-muted-foreground',
                )}
              >
                <span className={cn('size-1.5 rounded-full', active ? meta.dot : 'bg-muted-foreground/25')} />
                {meta.label}
                <span className="tabular-nums text-muted-foreground/60">{counts[level]}</span>
              </button>
            )
          })}

          <div className="mx-1 h-4 w-px shrink-0 bg-border" />

          <Select value={source} onValueChange={setSource}>
            <SelectTrigger className="h-7 w-32 shrink-0 text-xs">
              <SelectValue placeholder="全部来源" />
            </SelectTrigger>
            <SelectContent className="max-h-80">
              <SelectItem value={ALL_SOURCES} className="text-xs">
                全部来源（{entries.length}）
              </SelectItem>
              {sources.map(([name, count]) => (
                <SelectItem key={name} value={name} className="text-xs">
                  {name}（{count}）
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="relative w-full min-w-0">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/60" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索消息、来源或详情"
              className="h-7 pl-7 pr-7 text-xs"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                title="清除搜索"
                className="absolute right-1 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground/60 hover:bg-accent hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="h-full overflow-y-auto font-mono text-xs"
        >
          {filtered.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6">
              <div className="geist-surface flex max-w-[440px] flex-col items-center gap-3.5 px-7 py-8 text-center font-sans">
                <div className="flex size-10 items-center justify-center rounded-md border border-border bg-secondary">
                  {emptyAll ? (
                    <ScrollText className="size-4 text-muted-foreground" />
                  ) : (
                    <Search className="size-4 text-muted-foreground" />
                  )}
                </div>
                <div className="space-y-1.5">
                  <p className="text-sm font-medium text-foreground">
                    {emptyAll ? '还没有日志' : '没有匹配的日志'}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {emptyAll
                      ? '模型调用、语音合成、语音识别、记忆检索等模块的运行记录会实时出现在这里。'
                      : '试试放宽级别筛选，或清空搜索关键词。'}
                  </p>
                </div>
                {emptyAll ? (
                  <Button size="sm" variant="outline" onClick={() => void handleReveal()}>
                    <FolderOpen className="size-3.5" />
                    打开日志目录
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={resetFilters}>
                    清除筛选
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="py-1">
              {visible.map((entry) => (
                <LogRow
                  key={entry.id}
                  entry={entry}
                  query={query}
                  compact={embedded}
                  expanded={expanded.has(entry.id)}
                  onToggle={toggleExpanded}
                />
              ))}
              {filtered.length > visible.length ? (
                <div className="flex justify-center py-3">
                  <button
                    type="button"
                    onClick={() => setShown((n) => n + PAGE_SIZE)}
                    className="rounded-lg bg-secondary px-3.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    显示更早的 {Math.min(PAGE_SIZE, filtered.length - visible.length)} 条
                  </button>
                </div>
              ) : (
                <div className="py-3 text-center text-xs text-muted-foreground/40">
                  — 已经到底了 —
                </div>
              )}
            </div>
          )}
        </div>

        {!following && filtered.length > 0 ? (
          <button
            type="button"
            onClick={jumpToLatest}
            className="geist-float absolute bottom-4 left-1/2 flex h-7 -translate-x-1/2 items-center gap-1.5 rounded-full px-3 font-mono text-xs text-foreground transition-colors hover:bg-accent"
          >
            <ArrowUp className="size-3" />
            {unseen > 0 ? `回到最新 · ${unseen} 条新日志` : '回到最新'}
          </button>
        ) : null}
      </div>
    </div>
  )
}

function HeaderButton({
  icon: Icon,
  label,
  iconOnly = false,
  onClick
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  iconOnly?: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
    >
      <Icon className="size-3.5" />
      {iconOnly ? null : label}
    </button>
  )
}

interface RowProps {
  entry: LogEntry
  query: string
  compact?: boolean
  expanded: boolean
  onToggle: (id: string) => void
}

const LogRow = React.memo(function LogRow({ entry, query, compact = false, expanded, onToggle }: RowProps) {
  const meta = LEVEL_META[entry.level]
  const hasDetails = Boolean(entry.details)
  return (
    <div
      onClick={hasDetails ? () => onToggle(entry.id) : undefined}
      className={cn(
        'flex items-start gap-2 border-l-2 border-transparent px-3 py-[3px] leading-[18px] transition-colors hover:bg-accent/40',
        compact && 'flex-wrap',
        hasDetails && 'cursor-pointer',
        entry.level === 'error' && 'border-l-red-500/60',
        entry.level === 'warn' && 'border-l-amber-500/60'
      )}
    >
      <span className="shrink-0 tabular-nums text-muted-foreground/55">
        {formatLogTimestamp(entry.timestamp)}
      </span>
      <span className={cn('w-10 shrink-0 font-semibold', meta.text)}>{meta.short}</span>
      <span
        className="w-20 shrink-0 truncate text-muted-foreground/80"
        title={entry.source}
      >
        {entry.source}
      </span>
      <div className={cn('min-w-0', compact ? 'w-full flex-none' : 'flex-1')}>
        <div
          className={cn(
            'whitespace-pre-wrap break-words',
            entry.level === 'debug' ? 'text-muted-foreground' : 'text-foreground/90'
          )}
        >
          {highlight(entry.message, query)}
        </div>
        {hasDetails ? (
          expanded ? (
            <pre className="mb-1 mt-1 whitespace-pre-wrap break-all rounded-md border border-border bg-card px-2.5 py-2 text-xs leading-[16px] text-muted-foreground">
              {highlight(entry.details ?? '', query)}
            </pre>
          ) : (
            <span className="text-xs text-muted-foreground/45">详情 · 点击展开</span>
          )
        ) : null}
      </div>
      {hasDetails ? (
        <ChevronRight
          className={cn(
            'mt-[3px] size-3 shrink-0 text-muted-foreground/40 transition-transform',
            expanded && 'rotate-90'
          )}
        />
      ) : null}
    </div>
  )
})

function highlight(text: string, query: string): React.ReactNode {
  const needle = query.trim()
  if (!needle || !text) return text
  const lowerText = text.toLowerCase()
  const lowerNeedle = needle.toLowerCase()
  const hits: number[] = []
  let from = 0
  while (hits.length < 50) {
    const at = lowerText.indexOf(lowerNeedle, from)
    if (at < 0) break
    hits.push(at)
    from = at + lowerNeedle.length
  }
  if (hits.length === 0) return text

  const parts: React.ReactNode[] = []
  let cursor = 0
  hits.forEach((at, i) => {
    if (at > cursor) parts.push(text.slice(cursor, at))
    parts.push(
      <mark key={i} className="rounded-sm bg-foreground/20 px-0.5 text-foreground">
        {text.slice(at, at + needle.length)}
      </mark>
    )
    cursor = at + needle.length
  })
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

function formatEntry(entry: LogEntry): string {
  const head = `[${formatLogTimestamp(entry.timestamp)}] ${LEVEL_META[entry.level].short} ${entry.source}: ${entry.message}`
  if (!entry.details) return head
  return `${head}\n${entry.details
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n')}`
}
