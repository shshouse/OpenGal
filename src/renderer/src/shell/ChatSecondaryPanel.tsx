import * as React from 'react'
import { Moon, Play, Plus, Search } from 'lucide-react'
import type { ChatMessage, RoleCardEntry } from '@shared/types'
import type { RoleRunningMap } from '@shared/role/runtime'
import { RoleAvatar } from '@/features/role/RoleAvatar'
import { Input } from '@/components/ui/input'
import { resolveRoleAvatarSrc } from '@/lib/avatar'
import { cn } from '@/lib/utils'
import { useChatStore } from '@/features/chat/chatStore'
import { useSubtitleStore } from '@/features/speech/subtitles'
import {
  formatPreviewTime,
  previewFromMessages,
  type SessionPreview,
} from '@/features/chat/sessionPreview'
import { DRAG, NO_DRAG } from './drag'

interface Props {
  roles: RoleCardEntry[]
  activeId: string | null
  creating: boolean
  runningById: RoleRunningMap
  activeAvatarUrl?: string | null
  avatarByRole?: Record<string, string>
  activeActivity?: string
  onSelectRole: (roleId: string) => void
  onCreateRole: () => void
  onToggleRunning: (roleId: string) => void
}

function labelOf(role: RoleCardEntry): string {
  return role.displayName ?? role.name
}

export function ChatSecondaryPanel({
  roles,
  activeId,
  creating,
  runningById,
  activeAvatarUrl,
  avatarByRole,
  activeActivity,
  onSelectRole,
  onCreateRole,
  onToggleRunning,
}: Props): React.JSX.Element {
  const [query, setQuery] = React.useState('')
  const [summaries, setSummaries] = React.useState<Record<string, SessionPreview>>({})
  const sessions = useChatStore((s) => s.sessions)
  const messages = useChatStore((s) => s.messages)
  const sessionId = useChatStore((s) => s.sessionId)
  const subtitleMode = useSubtitleStore((s) => s.preferences.mode)
  const roleIds = roles.map((r) => r.id).join('|')

  React.useEffect(() => {
    if (!roleIds) return
    let cancelled = false
    const ids = roleIds.split('|')
    for (const roleId of ids) {
      void useChatStore.getState().ensureHydrated?.(roleId)
      const loadSummary = window.opengal?.chatHistory?.summaries
      if (!loadSummary) continue
      void loadSummary(roleId)
        .then((res) => {
          const last = res.success && res.data?.length ? res.data[res.data.length - 1] : null
          if (!cancelled && last) {
            setSummaries((prev) => {
              if (prev[roleId]?.text === last.text && prev[roleId]?.ts === last.end_ts) return prev
              return { ...prev, [roleId]: { text: last.text, ts: last.end_ts } }
            })
          }
        })
        .catch(() => {
          // 历史摘要不可用时退回未归档消息与运行状态
        })
    }
    return () => {
      cancelled = true
    }
  }, [roleIds])

  const previews = React.useMemo(() => {
    const result: Record<string, SessionPreview> = {}
    const preferTranslation = subtitleMode === 'translated'
    for (const role of roles) {
      const source = role.id === sessionId ? messages : (sessions[role.id]?.messages ?? [])
      const preview = previewFromMessages(source as ChatMessage[], { preferTranslation })
      result[role.id] = preview.text ? preview : (summaries[role.id] ?? preview)
    }
    return result
  }, [roles, sessions, messages, sessionId, summaries, subtitleMode])

  const ordered = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    const indexById = new Map(roles.map((role, index) => [role.id, index]))
    return [...roles]
      .filter((role) => {
        if (!needle) return true
        return (
          labelOf(role).toLowerCase().includes(needle) ||
          (previews[role.id]?.text ?? '').toLowerCase().includes(needle)
        )
      })
      .sort((a, b) => {
        const tsDiff = (previews[b.id]?.ts ?? 0) - (previews[a.id]?.ts ?? 0)
        if (tsDiff !== 0) return tsDiff
        return (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0)
      })
  }, [roles, query, previews])

  return (
    <div className="flex h-full flex-col">
      <div
        style={DRAG}
        className="flex h-12 shrink-0 items-center justify-between border-b border-border pl-3.5 pr-2.5"
      >
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold tracking-tight">对话</span>
          {roles.length > 0 ? (
            <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground tabular-nums">
              {roles.length}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onCreateRole}
          title="新建角色"
          aria-label="新建角色"
          style={NO_DRAG}
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-md border transition-colors',
            creating
              ? 'border-foreground/40 bg-accent text-foreground'
              : 'border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground',
          )}
        >
          <Plus className="size-3.5" />
        </button>
      </div>

      <div className="shrink-0 px-2.5 pb-1.5 pt-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索角色或消息"
            aria-label="搜索角色或消息"
            className="h-8 pl-8 text-xs"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 pt-1">
        {roles.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center">
            <p className="text-xs font-medium text-foreground">还没有角色</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              点击右上角加号创建第一个陪伴角色
            </p>
          </div>
        ) : ordered.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-muted-foreground">没有匹配的角色</div>
        ) : (
          <div className="space-y-1">
            {ordered.map((role) => {
              const label = labelOf(role)
              const running = runningById[role.id] === true
              const selected = !creating && role.id === activeId
              const preview = previews[role.id]
              const src = resolveRoleAvatarSrc(
                role,
                avatarByRole?.[role.id] ?? (role.id === activeId ? activeAvatarUrl : null),
              )
              const fallbackText = running
                ? (role.id === activeId && activeActivity) ||
                  role.summary?.currentActivity ||
                  '待命中'
                : '休息中'

              return (
                <div
                  key={role.id}
                  className={cn(
                    'group relative flex items-center gap-2.5 rounded-md border px-2.5 py-2 transition-colors',
                    selected
                      ? 'border-border bg-accent/80 text-foreground shadow-surface'
                      : 'border-transparent hover:border-border/60 hover:bg-secondary/75',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelectRole(role.id)}
                    aria-current={selected ? 'true' : undefined}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <span className="relative size-9 shrink-0">
                      <RoleAvatar
                        src={src}
                        region={role.performance.avatar}
                        label={label}
                        className="size-9 text-[13px] font-medium text-muted-foreground"
                      />
                      <span
                        className={cn(
                          'absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2',
                          selected ? 'ring-accent' : 'ring-sidebar',
                          running ? 'bg-online' : 'bg-faint',
                        )}
                      />
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[13px] font-medium text-foreground">{label}</span>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-faint">
                          {formatPreviewTime(preview?.ts ?? null)}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate pr-5 text-xs text-muted-foreground">
                        {preview?.text || fallbackText}
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onToggleRunning(role.id)
                    }}
                    title={running ? `让${label}休息` : `唤醒${label}`}
                    aria-label={running ? `让${label}休息` : `唤醒${label}`}
                    className="absolute bottom-2 right-2 flex size-5 items-center justify-center rounded border border-transparent text-muted-foreground opacity-0 transition-[opacity,background-color,border-color,color] hover:border-border hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    {running ? <Moon className="size-3" /> : <Play className="size-3" />}
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
