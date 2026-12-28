import * as React from 'react'
import { Check, RefreshCw, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { RoleAvatar } from '@/features/role/RoleAvatar'
import { useRoleStore } from '@/features/role/roleStore'
import { resolveRoleAvatarSrc } from '@/lib/avatar'
import { cn } from '@/lib/utils'

export function RoleSettings() {
  const list = useRoleStore((s) => s.list)
  const activeId = useRoleStore((s) => s.activeId)
  const loading = useRoleStore((s) => s.loading)
  const error = useRoleStore((s) => s.error)
  const loadRoles = useRoleStore((s) => s.loadRoles)
  const setActive = useRoleStore((s) => s.setActive)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Users className="size-4 text-muted-foreground" /> 角色管理
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void loadRoles(activeId)}
          disabled={loading}
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          重新扫描
        </Button>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          {error}
        </div>
      )}

      {list.length === 0 && !loading && (
        <div className="geist-surface px-4 py-8 text-center text-xs text-muted-foreground">
          mods/role-card 下未发现可用角色卡
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {list.map((card) => {
          const active = card.id === activeId
          const label = card.displayName ?? card.name
          const avatarSrc = resolveRoleAvatarSrc(card, null)
          return (
            <button
              key={card.id}
              onClick={() => void setActive(card.id)}
              className={cn(
                'flex items-start gap-3 rounded-lg border p-4 text-left transition-colors',
                active
                  ? 'border-foreground/55 bg-secondary shadow-surface'
                  : 'border-border bg-card hover:border-foreground/25 hover:bg-secondary/60',
              )}
            >
              <RoleAvatar
                src={avatarSrc}
                region={card.performance.avatar}
                label={label}
                className="mt-0.5 size-10 shrink-0 text-sm font-medium text-muted-foreground"
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{label}</span>
                  {active && <Check className="size-4 shrink-0 text-foreground" />}
                </div>
                <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {card.persona.description || card.persona.personality}
                </span>
                <div className="mt-0.5 flex flex-wrap gap-1.5 font-mono text-[11px] text-muted-foreground">
                  <span className="rounded border border-border bg-background px-2 py-0.5">
                    TTS: {card.voice?.engine ?? '—'}
                  </span>
                  <span className="rounded border border-border bg-background px-2 py-0.5">
                    语言: {card.language || '未指定'}
                  </span>
                  {card.llm?.provider && (
                    <span className="rounded border border-border bg-background px-2 py-0.5">
                      LLM: {card.llm.provider}
                    </span>
                  )}
                  {card.windowMode && (
                    <span className="rounded border border-border bg-background px-2 py-0.5">
                      {card.windowMode}
                    </span>
                  )}
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
