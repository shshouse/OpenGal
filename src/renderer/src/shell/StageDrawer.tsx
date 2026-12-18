import * as React from 'react'
import { Moon, PanelRightClose, Pause, Play } from 'lucide-react'
import type { Live2DModelConfig, RoleCardEntry, RoleMode } from '@shared/types'
import { Button } from '@/components/ui/button'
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

  return (
    <aside
      data-role-stage
      className="flex h-full w-[290px] shrink-0 flex-col border-l bg-card/40 lg:w-[340px]"
    >
      <div className="flex h-12 shrink-0 select-none items-center gap-2 border-b bg-card/40 pl-3 pr-36">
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
          <span className="truncate text-xs font-medium text-muted-foreground">角色立绘</span>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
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
            <p>创建角色后，她会站在这里</p>
          </div>
        )}
      </div>

      {activeCard ? (
        <div className="flex shrink-0 flex-col gap-2 border-t bg-card px-3.5 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{activeLabel}</p>
              <p className="truncate text-xs text-muted-foreground">
                {!activeRunning
                  ? '休息中'
                  : liveActivity ||
                    (activeMode === 'life'
                      ? lifePaused
                        ? 'Life 已暂停'
                        : 'Life 自主生活中'
                      : 'Agent 待命陪伴中')}
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="flex rounded-md border bg-background p-0.5">
                <button
                  type="button"
                  onClick={() => onSwitchMode('agent')}
                  className={cn(
                    'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                    activeMode === 'agent'
                      ? 'bg-brand text-brand-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Agent
                </button>
                <button
                  type="button"
                  onClick={() => onSwitchMode('life')}
                  className={cn(
                    'rounded px-2 py-0.5 text-xs font-medium transition-colors',
                    activeMode === 'life'
                      ? 'bg-brand text-brand-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Life
                </button>
              </div>

              <Button
                type="button"
                variant={activeRunning ? 'outline' : 'default'}
                size="sm"
                onClick={() => onToggleRunning(activeCard.id)}
                className="h-7 px-2.5 text-xs"
              >
                {activeRunning ? <Moon className="size-3.5" /> : <Play className="size-3.5" />}
                {activeRunning ? '休息' : '唤醒'}
              </Button>
            </div>
          </div>

          {activeRunning && activeMode === 'life' ? (
            <div className="flex items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-1.5 text-xs">
              <span className="truncate text-muted-foreground">
                {lifePaused ? '自主循环已暂停' : '自主循环运行中'}
              </span>
              <button
                type="button"
                onClick={onToggleLifePaused}
                className="flex shrink-0 items-center gap-1 font-medium text-brand hover:underline"
              >
                {lifePaused ? <Play className="size-3" /> : <Pause className="size-3" />}
                {lifePaused ? '开始生活' : '暂停循环'}
              </button>
            </div>
          ) : null}

          {activeCard.outfitEntries && activeCard.outfitEntries.length > 1 ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">服装</span>
              <select
                value={activeCard.activeOutfitId ?? activeCard.performance.defaultOutfit ?? ''}
                onChange={(e) => onSetOutfit(activeCard.id, e.target.value)}
                className="h-7 flex-1 rounded-md border bg-background px-2 text-xs"
              >
                {activeCard.outfitEntries.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
      ) : null}
    </aside>
  )
}
