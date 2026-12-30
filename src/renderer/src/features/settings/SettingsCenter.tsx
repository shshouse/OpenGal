import * as React from 'react'
import type { AppConfig, Live2DModelConfig } from '@shared/types'
import { normalizeSettingsTab } from '@shared/ui/uiState'
import { MainHeader } from '@/shell/MainHeader'
import { SETTINGS_SECTIONS } from '@/shell/sections'
import { RoleSettings } from './RoleSettings'
import { RoleDisplaySettings } from './RoleDisplaySettings'
import { ModelSettings } from './ModelSettings'
import { TTSSettings } from './TTSSettings'
import { ASRSettings } from './ASRSettings'
import { PermissionsSettings } from './PermissionsSettings'
import { PluginSettings } from './PluginSettings'
import { MemorySettings } from './MemorySettings'
import { EnvironmentSettings } from './EnvironmentSettings'
import { SubtitleSettings } from './SubtitleSettings'

interface SettingsCenterProps {
  config: AppConfig | null
  model: Live2DModelConfig | null
  tab: string
  permissionsTargetRoleId?: string | null
  onSelectTab?: (tab: string) => void
  reserveWindowControls?: boolean
  onSave: (next: Partial<AppConfig>) => Promise<void>
}

export function SettingsCenter({
  config,
  model,
  tab,
  permissionsTargetRoleId,
  onSelectTab,
  reserveWindowControls = true,
  onSave,
}: SettingsCenterProps): React.JSX.Element {
  const activeTab = normalizeSettingsTab(tab)
  const sectionLabel =
    SETTINGS_SECTIONS.find((section) => section.value === activeTab)?.label ?? '角色模板'

  return (
    <div className="flex h-full min-w-0 flex-col bg-background">
      <MainHeader reserveWindowControls={reserveWindowControls}>
        <h1 className="truncate text-sm font-semibold tracking-tight">
          设置 <span className="font-normal text-muted-foreground">/ {sectionLabel}</span>
        </h1>
      </MainHeader>

      <div className="min-h-0 flex-1 overflow-auto p-5 sm:p-6">
        <div className="mx-auto w-full max-w-[780px] space-y-6">
          {activeTab === 'display' ? (
            <>
              <RoleDisplaySettings config={config} model={model} onSave={onSave} />
              <SubtitleSettings config={config} onSave={onSave} />
            </>
          ) : activeTab === 'llm' ? (
            <ModelSettings config={config} onSave={onSave} />
          ) : activeTab === 'tts' ? (
            <TTSSettings config={config} onSave={onSave} />
          ) : activeTab === 'asr' ? (
            <ASRSettings config={config} onSave={onSave} />
          ) : activeTab === 'permissions' ? (
            <PermissionsSettings
              config={config}
              initialRoleId={permissionsTargetRoleId}
              onOpenPluginsTab={onSelectTab ? () => onSelectTab('plugins') : undefined}
              onSave={onSave}
            />
          ) : activeTab === 'plugins' ? (
            <PluginSettings />
          ) : activeTab === 'memory' ? (
            <MemorySettings />
          ) : activeTab === 'environment' ? (
            <EnvironmentSettings config={config} onSave={onSave} />
          ) : (
            <RoleSettings />
          )}
        </div>
      </div>
    </div>
  )
}
