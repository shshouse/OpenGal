import * as React from 'react'
import { Moon, PanelRightClose, Pause, Play } from 'lucide-react'
import type { Live2DModelConfig, RoleCardEntry, RoleMode } from '@shared/types'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { RoleModeSwitch } from '@/features/role/RoleModeSwitch'
import { RoleStageCanvas } from '@/stage/RoleStageCanvas'
import { cn } from '@/lib/utils'
import { DRAG, NO_DRAG } from './drag'

interface Props {
  activeCard: RoleCardEntry | null
  model: Live2DModelConfig | null
  activeRunning: boolean
  activeMode: RoleMode
  lifePaused: boolean
  liveActivity: string
  previewPortraitUrl: string | null
  avatarCaptureRequest: number
  onClose: () => void
  onTransformChange: (next: { scale: number; xRatio: number; yRatio: number }) => void
  onSnapshot: (url: string) => void
  onCapture: (url: string) => void
  onSwitchMode: (mode: RoleMode) => void
  onToggleRunning: (roleId: string) => void
  onToggleLifePaused: () => void
  onSetOutfit: (roleId: string, outfitId: string) => void
}

export function StageDrawer({
  activeCard,
  model,
  activeRunning,
  activeMode,
  lifePaused,
  liveActivity,
  previewPortraitUrl,
  avatarCaptureRequest,
  onClose,
  onTransformChange,
  onSnapshot,
  onCapture,
  onSwitchMode,
  onToggleRunning,
  onToggleLifePaused,
  onSetOutfit,
}: Props): React.JSX.Element {
  const activeLabel = activeCard?.displayName ?? activeCard?.name ?? '角色立绘'
  const statusText = !activeRunning
    ? '休息中'
    : liveActivity ||
      (activeMode === 'life'
        ? lifePaused
          ? '自主生活已暂停'
          : '自主生活中'
        : '在线')

  return (
    <aside
      data-role-stage
      className="flex h-full w-[296px] shrink-0 flex-col border-l border-border bg-sidebar lg:w-[340px]"
    >
      <div className="flex h-12 shrink-0 select-none items-center gap-2 border-b border-border pl-3 pr-36">
        <button
          type="button"
          onClick={onClose}
          title="收起角色立绘"
          aria-label="收起角色立绘"
          style={NO_DRAG}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <PanelRightClose className="size-4" />
        </button>
        <div className="flex h-full min-w-0 flex-1 items-center" style={DRAG}>
          <span className="truncate font-mono text-xs font-medium text-muted-foreground">角色立绘</span>
        </div>
      </div>

      <div className="geist-grid-bg relative min-h-0 flex-1 overflow-hidden">
        {activeCard || previewPortraitUrl ? (
          <RoleStageCanvas
            role={activeCard}
            model={model}
            sleeping={!activeRunning}
            outfitId={activeCard?.activeOutfitId}
            previewPortraitUrl={previewPortraitUrl}
            onTransformChange={onTransformChange}
            onSnapshot={onSnapshot}
            avatarRegion={activeCard?.performance.avatar}
            captureRequest={avatarCaptureRequest}
            onCapture={onCapture}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-muted-foreground">
            <p>创建角色后，她会出现在这里</p>
          </div>
        )}
      </div>

      {activeCard ? (
        <div className="flex shrink-0 flex-col gap-2.5 border-t border-border bg-background px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold">{activeLabel}</p>
              <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                <span className={cn('size-1.5 shrink-0 rounded-full', activeRunning ? 'bg-online' : 'bg-faint')} />
                <span className="truncate">{statusText}</span>
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <RoleModeSwitch value={activeMode} onChange={onSwitchMode} />

              <Button
                type="button"
                variant={activeRunning ? 'outline' : 'default'}
                size="sm"
                onClick={() => onToggleRunning(activeCard.id)}
                className="h-7 px-2.5 text-xs"
              >
                {activeRunning ? <Moon className="size-3" /> : <Play className="size-3 fill-current" />}
                {activeRunning ? '休息' : '唤醒'}
              </Button>
            </div>
          </div>

          {activeRunning && activeMode === 'life' ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs">
              <span className="truncate text-muted-foreground">
                {lifePaused ? '自主循环已暂停' : '自主循环运行中'}
              </span>
              <button
                type="button"
                onClick={onToggleLifePaused}
                className="flex shrink-0 items-center gap-1 font-medium text-foreground hover:underline"
              >
                {lifePaused ? <Play className="size-3 fill-current" /> : <Pause className="size-3" />}
                {lifePaused ? '开始生活' : '暂停循环'}
              </button>
            </div>
          ) : null}

          {activeCard.outfitEntries && activeCard.outfitEntries.length > 1 ? (
            <div className="flex items-center gap-2.5">
              <span className="shrink-0 text-xs text-muted-foreground">服装</span>
              <NativeSelect
                value={activeCard.activeOutfitId ?? activeCard.performance.defaultOutfit ?? ''}
                onChange={(e) => onSetOutfit(activeCard.id, e.target.value)}
                className="h-7 text-xs"
              >
                {activeCard.outfitEntries.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          ) : null}
        </div>
      ) : null}
    </aside>
  )
}
