import * as React from 'react'
import { PanelRightClose, PanelRightOpen } from 'lucide-react'
import type { AppConfig, RoleCardEntry } from '@shared/types'
import { Button } from '@/components/ui/button'
import { MainHeader } from '@/shell/MainHeader'
import { ROLE_STUDIO_SECTIONS } from '@/shell/sections'
import { MemorySettings } from '@/features/settings/MemorySettings'
import { useRoleStore } from '@/features/role/roleStore'
import { resolveRoleAvatarSrc } from '@/lib/avatar'
import { cn } from '@/lib/utils'
import { PersonaPanel } from './PersonaPanel'
import { RoleAvatar } from './RoleAvatar'
import { RoleDiaryPanel } from './RoleDiaryPanel'
import { RoleStatusPanel } from './RoleStatusPanel'
import { RoleTracePanel } from './RoleTracePanel'
import { RoleTransferPanel } from './RoleTransferPanel'

interface Props {
  role: RoleCardEntry | null
  config?: AppConfig | null
  tab: string
  stageOpen: boolean
  reserveWindowControls: boolean
  onToggleStage: () => void
  onClose: () => void
  onRoleDeleted: () => void
  onOpenDisplaySettings: () => void
  onOpenTtsSettings: () => void
  onOpenModelSettings: () => void
  onOpenPermissionsSettings?: (roleId: string) => void
  avatarSrc?: string | null
  onRequestAvatarSrc?: () => void
}

export function RoleStudio({
  role,
  config,
  tab,
  stageOpen,
  reserveWindowControls,
  onToggleStage,
  onClose,
  onRoleDeleted,
  onOpenDisplaySettings,
  onOpenTtsSettings,
  onOpenModelSettings,
  onOpenPermissionsSettings,
  avatarSrc,
  onRequestAvatarSrc,
}: Props): React.JSX.Element {
  async function refreshRole(): Promise<void> {
    await useRoleStore.getState().loadRoles(useRoleStore.getState().activeId)
  }

  if (!role) {
    return (
      <div className="flex h-full flex-col bg-background">
        <MainHeader reserveWindowControls={reserveWindowControls}>
          <h1 className="truncate text-[15px] font-semibold">角色档案</h1>
        </MainHeader>
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <p className="text-sm text-muted-foreground">当前没有选中的角色</p>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            去创建角色
          </Button>
        </div>
      </div>
    )
  }

  const label = role.displayName ?? role.name
  const sectionLabel =
    ROLE_STUDIO_SECTIONS.find((section) => section.value === tab)?.label ?? '运行与状态'
  const headerAvatar = resolveRoleAvatarSrc(role, avatarSrc ?? null)

  return (
    <div className="flex h-full min-w-0 flex-col bg-background">
      <MainHeader
        reserveWindowControls={reserveWindowControls}
        actions={
          <button
            type="button"
            onClick={onToggleStage}
            title={stageOpen ? '收起角色立绘' : '展开角色立绘'}
            aria-label={stageOpen ? '收起角色立绘' : '展开角色立绘'}
            className={cn(
              'flex size-8 items-center justify-center rounded-md border transition-colors',
              stageOpen
                ? 'border-border bg-accent text-foreground'
                : 'border-transparent text-muted-foreground hover:border-border hover:bg-secondary hover:text-foreground',
            )}
          >
            {stageOpen ? <PanelRightClose className="size-4" /> : <PanelRightOpen className="size-4" />}
          </button>
        }
      >
        <RoleAvatar
          src={headerAvatar}
          region={role.performance.avatar}
          label={label}
          className="size-6 text-xs font-medium text-foreground"
        />
        <h1 className="truncate text-sm font-semibold tracking-tight">
          {label} <span className="font-normal text-muted-foreground">/ {sectionLabel}</span>
        </h1>
      </MainHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[780px] px-6 py-6">
          {tab === 'diary' ? (
            <RoleDiaryPanel key={role.id} role={role} />
          ) : tab === 'trace' ? (
            <RoleTracePanel key={role.id} role={role} />
          ) : tab === 'persona' ? (
            <PersonaPanel key={role.id} role={role} onSaved={() => void refreshRole()} />
          ) : tab === 'memory' ? (
            <MemorySettings key={role.id} roleId={role.id} />
          ) : tab === 'transfer' ? (
            <RoleTransferPanel
              key={role.id}
              role={role}
              avatarSrc={avatarSrc}
              onRequestAvatarSrc={onRequestAvatarSrc}
              onAvatarSaved={() => void refreshRole()}
              onDeleted={onRoleDeleted}
              onOpenDisplaySettings={onOpenDisplaySettings}
              onOpenTtsSettings={onOpenTtsSettings}
              onOpenModelSettings={onOpenModelSettings}
            />
          ) : (
            <RoleStatusPanel
              key={role.id}
              role={role}
              config={config}
              onOpenPermissions={
                onOpenPermissionsSettings ? () => onOpenPermissionsSettings(role.id) : undefined
              }
            />
          )}
        </div>
      </div>
    </div>
  )
}
