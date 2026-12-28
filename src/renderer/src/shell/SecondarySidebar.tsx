import * as React from 'react'
import type { RoleCardEntry } from '@shared/types'
import type { RoleRunningMap } from '@shared/role/runtime'
import type { AppViewName } from '@shared/ui/uiState'
import { ChatSecondaryPanel } from './ChatSecondaryPanel'
import { LogsSecondaryPanel } from './LogsSecondaryPanel'
import { MarketSecondaryPanel } from './MarketSecondaryPanel'
import { RoleSecondaryPanel } from './RoleSecondaryPanel'
import { SettingsSecondaryPanel } from './SettingsSecondaryPanel'
import { WorkshopSecondaryPanel } from './WorkshopSecondaryPanel'

interface Props {
  view: AppViewName
  roles: RoleCardEntry[]
  activeRoleId: string | null
  runningById: RoleRunningMap
  activeAvatarUrl?: string | null
  avatarByRole?: Record<string, string>
  activeActivity?: string
  roleTab: string
  settingsTab: string
  onSelectRole: (roleId: string) => void
  onCreateRole: () => void
  onToggleRunning: (roleId: string) => void
  onSelectRoleTab: (tab: string) => void
  onSelectSettingsTab: (tab: string) => void
}

export function SecondarySidebar({
  view,
  roles,
  activeRoleId,
  runningById,
  activeAvatarUrl,
  avatarByRole,
  activeActivity,
  roleTab,
  settingsTab,
  onSelectRole,
  onCreateRole,
  onToggleRunning,
  onSelectRoleTab,
  onSelectSettingsTab,
}: Props): React.JSX.Element {
  return (
    <aside
      aria-label="二级导航"
      className="flex h-full w-64 shrink-0 flex-col border-r border-border bg-sidebar lg:w-[268px]"
    >
      {view === 'role' || view === 'home' ? (
        <RoleSecondaryPanel
          roles={roles}
          activeId={activeRoleId}
          tab={roleTab}
          onSelectTab={onSelectRoleTab}
          onSelectRole={onSelectRole}
          onCreateRole={onCreateRole}
        />
      ) : view === 'workshop' ? (
        <WorkshopSecondaryPanel />
      ) : view === 'market' ? (
        <MarketSecondaryPanel />
      ) : view === 'settings' ? (
        <SettingsSecondaryPanel tab={settingsTab} onSelectTab={onSelectSettingsTab} />
      ) : view === 'logs' ? (
        <LogsSecondaryPanel />
      ) : (
        <ChatSecondaryPanel
          roles={roles}
          activeId={activeRoleId}
          creating={view === 'create'}
          runningById={runningById}
          activeAvatarUrl={activeAvatarUrl}
          avatarByRole={avatarByRole}
          activeActivity={activeActivity}
          onSelectRole={onSelectRole}
          onCreateRole={onCreateRole}
          onToggleRunning={onToggleRunning}
        />
      )}
    </aside>
  )
}
