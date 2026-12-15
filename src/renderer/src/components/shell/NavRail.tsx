import * as React from 'react'
import {
  Hammer,
  MessageCircle,
  MonitorUp,
  Plus,
  Settings,
  Store,
  Terminal,
  UserRound,
} from 'lucide-react'
import type { RoleCardEntry } from '@shared/types'
import type { AppViewName } from '@shared/ui/uiState'
import { RoleAvatar } from '@/components/role/RoleAvatar'
import { cn } from '@/lib/utils'
import { useLogsStore } from '@/features/logs/logsStore'
import { DRAG, NO_DRAG } from './drag'

interface Props {
  view: AppViewName
  onNavigate: (view: AppViewName) => void
  activeRole?: RoleCardEntry | null
  activeRunning?: boolean
  avatarUrl?: string | null
  hasRoles?: boolean
  onOpenMate?: () => void
}

const TOP_NAV = [
  { view: 'chat', label: '对话', icon: MessageCircle },
  { view: 'role', label: '角色档案', icon: UserRound },
  { view: 'workshop', label: '模组工坊', icon: Hammer },
  { view: 'market', label: '模组市场', icon: Store },
] as const

function RailButton({
  icon: Icon,
  label,
  active,
  badge,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  active?: boolean
  badge?: number
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      style={NO_DRAG}
      className={cn(
        'relative flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors',
        active ? 'bg-brand/15 text-brand' : 'hover:bg-accent hover:text-foreground',
      )}
    >
      <Icon className="size-[18px]" />
      {badge && badge > 0 ? (
        <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-xs leading-none text-destructive-foreground tabular-nums">
          {badge > 99 ? '99+' : badge}
        </span>
      ) : null}
    </button>
  )
}

export function NavRail({
  view,
  onNavigate,
  activeRole = null,
  activeRunning = false,
  avatarUrl = null,
  hasRoles = false,
  onOpenMate,
}: Props): React.JSX.Element {
  const errorCount = useLogsStore((state) =>
    state.entries.reduce(
      (count, entry) => (entry.level === 'error' || entry.level === 'warn' ? count + 1 : count),
      0,
    ),
  )

  const [mateOpen, setMateOpen] = React.useState(false)
  React.useEffect(() => {
    void window.opengal?.mate?.isOpen?.().then((res) => {
      if (res?.success && typeof res.data === 'boolean') setMateOpen(res.data)
    })
    const off = window.opengal?.mate?.onStatus?.((status) => setMateOpen(status.open))
    return () => {
      off?.()
    }
  }, [])

  const activeLabel = activeRole?.displayName ?? activeRole?.name ?? '新建角色'
  const avatarSrc =
    activeRole?.avatarFileUrl ??
    activeRole?.spriteFrames?.idle ??
    activeRole?.layeredSpriteFrames?.baseUrl ??
    avatarUrl ??
    null

  return (
    <nav
      aria-label="主导航"
      style={DRAG}
      className="flex h-full w-14 shrink-0 select-none flex-col items-center border-r bg-card py-3"
    >
      <div className="mb-3" style={NO_DRAG}>
        {activeRole ? (
          <button
            type="button"
            onClick={() => onNavigate(view === 'role' || view === 'home' ? 'chat' : 'role')}
            title={`${activeLabel} · ${activeRunning ? '运行中' : '休息中'}`}
            aria-label={activeLabel}
            className="relative flex size-9 items-center justify-center overflow-visible rounded-md border bg-background transition-colors hover:border-brand"
          >
            <RoleAvatar
              src={avatarSrc}
              region={activeRole.performance.avatar}
              label={activeLabel}
              className="size-full rounded-md text-xs font-medium"
            />
            <span
              className={cn(
                'absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-card',
                activeRunning ? 'bg-brand' : 'bg-muted-foreground/45',
              )}
            />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onNavigate('create')}
            title="新建角色"
            aria-label="新建角色"
            className="flex size-9 items-center justify-center rounded-md border border-dashed text-muted-foreground transition-colors hover:border-brand hover:text-foreground"
          >
            <Plus className="size-4" />
          </button>
        )}
      </div>

      <div className="flex flex-col items-center gap-1.5">
        {TOP_NAV.map((item) => {
          const active =
            item.view === 'chat'
              ? view === 'chat' || view === 'create'
              : item.view === 'role'
                ? view === 'role' || view === 'home'
                : view === item.view
          return (
            <RailButton
              key={item.view}
              icon={item.icon}
              label={item.label}
              active={active}
              onClick={() => onNavigate(item.view)}
            />
          )
        })}
      </div>

      <div className="mt-auto flex flex-col items-center gap-1.5">
        {hasRoles && onOpenMate ? (
          <RailButton
            icon={MonitorUp}
            label="桌面陪伴"
            active={mateOpen}
            onClick={() => {
              if (mateOpen) void window.opengal.mate.close()
              else onOpenMate()
            }}
          />
        ) : null}
        <RailButton
          icon={Terminal}
          label="运行日志"
          active={view === 'logs'}
          badge={errorCount}
          onClick={() => onNavigate('logs')}
        />
        <RailButton
          icon={Settings}
          label="设置"
          active={view === 'settings'}
          onClick={() => onNavigate('settings')}
        />
      </div>
    </nav>
  )
}
