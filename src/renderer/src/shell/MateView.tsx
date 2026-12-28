import * as React from 'react'
import { LayoutGrid, Lock, MessageSquareText, Moon, Pause, Play, Trash2, Unlock, X } from 'lucide-react'
import type { Live2DModelConfig, RoleMode } from '@shared/types'
import { isRoleRunning } from '@shared/role/runtime'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { ChatComposerBar } from '@/features/chat/ChatComposerBar'
import { ChatThread } from '@/features/chat/ChatThread'
import { RoleStageCanvas } from '@/stage/RoleStageCanvas'
import { cn } from '@/lib/utils'
import { useASRStore } from '@/features/speech/asrStore'
import { useChatStore } from '@/features/chat/chatStore'
import { applyEmotion, playMotionGroup, setEyesClosed } from '@/stage/live2dBus'
import { mergeSavedTransform } from '@/stage/modelTransform'
import { startLogsBridge } from '@/features/logs/logsStore'
import { startPipeline } from '@/features/pipeline'
import { pipelineBus } from '@/features/pipeline/pipelineBus'
import { useRoleRuntimeStore } from '@/features/role/roleRuntimeStore'
import { useRoleStore } from '@/features/role/roleStore'
import { useSpokenLineStore } from '@/features/speech/spokenLine'
import { displaySubtitle, subtitleForSegment, useSubtitleStore } from '@/features/speech/subtitles'
import { maybeGreet, useStartupStore } from '@/shell/startupStore'

const DRAG_THRESHOLD_PX = 6

export default function MateView(): React.JSX.Element {
  const [model, setModel] = React.useState<Live2DModelConfig | null>(null)
  const [drawerOpen, setDrawerOpen] = React.useState(false)
  const [subtitleLine, setSubtitleLine] = React.useState('')
  const [controlsHovered, setControlsHovered] = React.useState(false)
  const [locked, setLocked] = React.useState(false)
  const [zoomLabel, setZoomLabel] = React.useState<string | null>(null)
  const [liveActivity, setLiveActivity] = React.useState('')
  const [lifePaused, setLifePaused] = React.useState(true)
  const [witnessActive, setWitnessActive] = React.useState(false)
  const lastMoodRef = React.useRef<string>('')
  const dragRef = React.useRef<{ x: number; y: number; dragging: boolean } | null>(null)
  const stageRef = React.useRef<HTMLDivElement | null>(null)
  const zoomTimerRef = React.useRef<number | null>(null)

  const roles = useRoleStore((s) => s.list)
  const activeId = useRoleStore((s) => s.activeId)
  const loadRoles = useRoleStore((s) => s.loadRoles)
  const activeRole = roles.find((card) => card.id === activeId) ?? null

  const runningById = useRoleRuntimeStore((s) => s.byId)
  const running = isRoleRunning(runningById, activeId)
  const sleeping = !running
  const streamingSegments = useChatStore((s) => s.streamingSegments)
  const spoken = useSpokenLineStore((s) => s)
  useSubtitleStore((s) => s.records)
  useSubtitleStore((s) => s.preferences)

  React.useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    void window.opengal.mate.getLocked?.().then((res) => {
      if (res.success && typeof res.data === 'boolean') setLocked(res.data)
    })
    const offStatus = window.opengal.mate.onStatus?.((status) => {
      if (typeof status.locked === 'boolean') setLocked(status.locked)
    })
    void window.opengal.witness?.status?.().then((res) => {
      if (res?.success && res.data) setWitnessActive(res.data.active)
    }).catch(() => {})
    const offWitness = window.opengal.witness?.onChanged?.((st) => {
      setWitnessActive(st.active)
    })
    return () => {
      offStatus?.()
      offWitness?.()
      if (zoomTimerRef.current !== null) window.clearTimeout(zoomTimerRef.current)
      window.opengal.mate.setIgnoreMouse(false)
    }
  }, [])

  React.useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (locked || e.deltaY === 0) return
      e.preventDefault()
      void window.opengal.mate.resizeByWheel?.(e.deltaY).then((res) => {
        if (!res.success || !res.data) return
        setZoomLabel(`${Math.round(res.data.scale * 100)}%`)
        if (zoomTimerRef.current !== null) window.clearTimeout(zoomTimerRef.current)
        zoomTimerRef.current = window.setTimeout(() => {
          zoomTimerRef.current = null
          setZoomLabel(null)
        }, 900)
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
    }
  }, [locked])

  React.useEffect(() => {
    const handle = startPipeline()
    const stopLogs = startLogsBridge()
    return () => {
      stopLogs()
      handle.dispose()
    }
  }, [])

  React.useEffect(
    () =>
      window.opengal.role.onOutfitChanged(() => {
        void useRoleStore.getState().loadRoles()
      }),
    [],
  )

  React.useEffect(() => {
    const syncItem = (item?: { lifePaused: boolean; state: { mood: string; currentActivity: string } }): void => {
      if (!item) return
      setLifePaused(item.lifePaused)
      setLiveActivity(item.state.currentActivity || '')
      if (item.state.mood && item.state.mood !== lastMoodRef.current) {
        lastMoodRef.current = item.state.mood
        applyEmotion(item.state.mood)
      }
    }
    void window.opengal.runtime?.snapshot?.().then((res) => {
      if (res.success && res.data && activeId) syncItem(res.data.roles[activeId])
    })
    const off = window.opengal.runtime?.onChanged?.((snap) => {
      if (activeId) syncItem(snap.roles[activeId])
    })
    return () => {
      off?.()
    }
  }, [activeId])

  React.useEffect(() => {
    void (async () => {
      const [cfgRes, snapRes] = await Promise.all([
        window.opengal.config.get(),
        window.opengal.runtime.snapshot().catch(() => null),
      ])
      if (snapRes?.success && snapRes.data) {
        useRoleRuntimeStore.getState().hydrateSnapshot(snapRes.data)
      } else if (cfgRes.success && cfgRes.data) {
        useRoleRuntimeStore.getState().hydrate(cfgRes.data.runningRoles)
      }
      if (cfgRes.success && cfgRes.data) {
        await useASRStore.getState().applySettings(cfgRes.data.asr).catch(() => {})
        await loadRoles(snapRes?.data?.focusedRoleId ?? cfgRes.data.activeRoleId)
      }
    })()
  }, [loadRoles])

  React.useEffect(() => {
    if (!activeId) return
    void (async () => {
      const cfg = (await window.opengal.config.get()).data
      const fromCard = await window.opengal.model.resolveFromCard(activeId)
      if (fromCard.success && fromCard.data) {
        setModel(mergeSavedTransform(fromCard.data, cfg?.model))
        return
      }
      if (cfg?.model?.modelUrl) {
        setModel(cfg.model)
        return
      }
      const fallback = await window.opengal.model.resolveDefault()
      if (fallback.success && fallback.data) setModel(fallback.data)
    })()
  }, [activeId])

  React.useEffect(() => {
    setEyesClosed(!running)
    if (running) {
      if (useStartupStore.getState().phase !== 'awake') useStartupStore.getState().beginBoot()
      else void maybeGreet()
      return
    }
    pipelineBus.emit('pipeline:abort', undefined)
    void window.opengal.tts.cancel()
  }, [activeId, running])

  // 台词气泡仅展示角色自身台词，绝不混入用户输入
  React.useEffect(() => {
    if (!activeId) {
      setSubtitleLine('')
      return
    }
    const streamingText = streamingSegments.map((s) => s.item.text).join('').trim()
    if (spoken.mode === 'speech' && spoken.roleId === activeId && spoken.text) {
      const line = subtitleForSegment(activeId, spoken.segmentId, spoken.text).trim()
      if (line) {
        setSubtitleLine(line)
        return
      }
    }
    if (streamingText) {
      setSubtitleLine(displaySubtitle(activeId, streamingText))
    }
  }, [activeId, spoken.mode, spoken.roleId, spoken.segmentId, spoken.text, streamingSegments])

  React.useEffect(() => {
    if (!subtitleLine || streamingSegments.length > 0) return
    const timer = window.setTimeout(() => setSubtitleLine(''), 7000)
    return () => window.clearTimeout(timer)
  }, [subtitleLine, streamingSegments.length])

  async function toggleDrawer(): Promise<void> {
    const next = !drawerOpen
    setDrawerOpen(next)
    await window.opengal.mate.setDrawerOpen(next).catch(() => {})
  }

  async function openStudioWindow(): Promise<void> {
    if (drawerOpen) {
      setDrawerOpen(false)
      await window.opengal.mate.setDrawerOpen(false).catch(() => {})
    }
    await window.opengal.mate.openStudio()
  }

  async function toggleRunning(): Promise<void> {
    if (!activeRole) return
    const next = !running
    const res = await window.opengal.runtime.setRunning(activeRole.id, next)
    if (res.success && res.data) useRoleRuntimeStore.getState().hydrateSnapshot(res.data)
  }

  async function toggleMode(): Promise<void> {
    if (!activeRole) return
    const nextMode: RoleMode = activeRole.mode === 'life' ? 'agent' : 'life'
    await window.opengal.runtime.setMode(activeRole.id, nextMode)
    await loadRoles(activeRole.id)
  }

  async function toggleLocked(): Promise<void> {
    const next = !locked
    dragRef.current = null
    setLocked(next)
    await window.opengal.mate.setLocked?.(next).catch(() => {})
  }

  const onStagePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (locked || e.button !== 0) return
    dragRef.current = { x: e.screenX, y: e.screenY, dragging: false }
    e.currentTarget.setPointerCapture(e.pointerId)
    void window.opengal.mate.dragStart()
  }

  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const s = dragRef.current
    if (!s || locked) return
    if (e.buttons === 0) {
      dragRef.current = null
      void window.opengal.mate.dragEnd?.()
      return
    }
    if (!s.dragging) {
      if (Math.hypot(e.screenX - s.x, e.screenY - s.y) < DRAG_THRESHOLD_PX) return
      s.dragging = true
    }
    void window.opengal.mate.dragMove()
  }

  const onStagePointerEnd = (e: React.PointerEvent<HTMLDivElement>): void => {
    const s = dragRef.current
    dragRef.current = null
    if (s) {
      void window.opengal.mate.dragEnd?.()
      if (!s.dragging && e.type === 'pointerup') playMotionGroup('click')
    }
  }

  const roleLabel = activeRole?.displayName ?? activeRole?.name ?? '未选择角色'
  const currentMode = activeRole?.mode ?? 'agent'

  return (
    <div
      className="flex h-full w-full select-none gap-2 p-2"
      style={{ background: 'transparent' }}
      onMouseEnter={() => {
        setControlsHovered(true)
        if (!locked || drawerOpen) window.opengal.mate.setIgnoreMouse(false)
      }}
      onMouseLeave={() => {
        setControlsHovered(false)
        if (!drawerOpen) window.opengal.mate.setIgnoreMouse(true)
      }}
    >
      {drawerOpen ? (
        <aside className="geist-float flex h-full w-[332px] shrink-0 flex-col overflow-hidden rounded-lg bg-background/95 text-foreground">
          <header className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3.5">
            <span className="truncate text-xs font-medium">{roleLabel} · 对话记录</span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => useChatStore.getState().clear()}
                title="清空当前对话"
                aria-label="清空当前对话"
                className="size-7 text-muted-foreground hover:text-foreground"
              >
                <Trash2 className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => void toggleDrawer()}
                title="收起对话记录"
                aria-label="收起对话记录"
                className="size-7 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </Button>
            </div>
          </header>
          <div className="min-h-0 flex-1 select-text">
            <ChatThread roleLabel={roleLabel} showAvatar={false} />
          </div>
        </aside>
      ) : null}

      <div className="relative flex min-w-0 flex-1 flex-col">
        <div
          onMouseEnter={() => window.opengal.mate.setIgnoreMouse(false)}
          onMouseLeave={() => {
            if (locked && !drawerOpen) window.opengal.mate.setIgnoreMouse(true)
          }}
          className={cn(
            'geist-float z-20 flex items-center justify-between gap-1.5 rounded-lg bg-popover/95 px-2.5 py-1.5 transition-opacity',
            controlsHovered || drawerOpen || !activeRole ? 'opacity-100' : 'opacity-0 focus-within:opacity-100',
          )}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {roles.length > 1 ? (
              <div className="w-[116px] shrink-0">
                <NativeSelect
                  value={activeId ?? ''}
                  onChange={(e) => {
                    const id = e.target.value
                    if (id) {
                      void useRoleStore.getState().setActive(id)
                    }
                  }}
                  aria-label="切换当前角色"
                  className="h-7 rounded-md pl-2 pr-6 text-xs"
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.displayName ?? r.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : (
              <span className="max-w-[112px] truncate px-1 text-xs font-medium">{roleLabel}</span>
            )}

            {activeRole ? (
              <button
                type="button"
                onClick={() => void toggleMode()}
                title="切换 Agent 与 Life 模式"
                className={cn(
                  'rounded-md px-2 py-0.5 text-xs font-medium transition-colors',
                  currentMode === 'life'
                    ? 'bg-accent text-foreground'
                    : 'bg-secondary text-muted-foreground hover:text-foreground',
                )}
              >
                {currentMode === 'life' ? 'Life' : 'Agent'}
              </button>
            ) : null}

            {activeRole && currentMode === 'life' && running ? (
              <button
                type="button"
                onClick={() => void window.opengal.runtime.setLifePaused(activeRole.id, !lifePaused)}
                title={lifePaused ? '开始自主生活循环' : '暂停自主生活循环'}
                className="flex items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {lifePaused ? <Play className="size-3" /> : <Pause className="size-3" />}
                <span>{lifePaused ? '开始' : '暂停'}</span>
              </button>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => void toggleLocked()}
              aria-pressed={locked}
              title={locked ? '已锁定（点击解锁拖动与缩放）' : '锁定位置与大小并开启点击穿透'}
              aria-label={locked ? '解锁桌面模式' : '锁定桌面模式'}
              className={cn('size-7', locked && 'bg-accent text-foreground')}
            >
              {locked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
            </Button>
            {activeRole ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => void toggleRunning()}
                title={running ? '让角色休息' : '唤醒角色'}
                aria-label={running ? '让角色休息' : '唤醒角色'}
                className="size-7"
              >
                {running ? <Moon className="size-3.5" /> : <Play className="size-3.5" />}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => void toggleDrawer()}
              aria-pressed={drawerOpen}
              title="侧栏展开对话记录"
              aria-label="侧栏展开对话记录"
              className={cn('size-7', drawerOpen && 'bg-accent text-accent-foreground')}
            >
              <MessageSquareText className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void openStudioWindow()}
              className="h-7 px-2 text-xs"
            >
              <LayoutGrid className="size-3.5" />
              工作台
            </Button>
          </div>
        </div>

        <div
          ref={stageRef}
          className="relative min-h-0 flex-1"
          style={{ cursor: locked ? 'default' : 'grab' }}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={onStagePointerEnd}
          onPointerCancel={onStagePointerEnd}
        >
          <RoleStageCanvas
            role={activeRole}
            model={model}
            sleeping={sleeping}
            outfitId={activeRole?.activeOutfitId}
            transparent
            mate
            onSnapshot={(dataUrl) => window.opengal.mate.emitAvatar(dataUrl)}
          />

          {witnessActive ? (
            <button
              type="button"
              onMouseEnter={() => window.opengal.mate.setIgnoreMouse(false)}
              onMouseLeave={() => {
                if (locked && !drawerOpen) window.opengal.mate.setIgnoreMouse(true)
              }}
              onClick={() => {
                void window.opengal.config.get().then((res) => {
                  if (res.success && res.data) {
                    void window.opengal.config.set({
                      witness: { ...res.data.witness, enabled: false },
                    })
                  }
                })
              }}
              title="点击暂停陪伴见证"
              className="geist-float absolute right-2 top-2 z-20 inline-flex items-center gap-1.5 rounded-full bg-popover/95 px-2.5 py-0.5 text-xs text-foreground transition-colors hover:bg-accent"
            >
              <span className="size-1.5 rounded-full bg-online" />
              见证中
            </button>
          ) : null}

          {zoomLabel ? (
            <div className="pointer-events-none absolute inset-x-2 top-2 z-20 flex justify-center">
              <span className="geist-float rounded-full bg-popover/95 px-2.5 py-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
                {zoomLabel}
              </span>
            </div>
          ) : controlsHovered && running && liveActivity ? (
            <div className="pointer-events-none absolute inset-x-2 top-2 z-10 flex justify-center">
              <span className="geist-float max-w-full truncate rounded-full bg-popover/95 px-2.5 py-0.5 font-mono text-xs text-muted-foreground">
                {liveActivity}
              </span>
            </div>
          ) : null}

          {subtitleLine ? (
            <div className="pointer-events-none absolute inset-x-2 bottom-2 z-10">
              <div className="geist-float rounded-lg bg-popover/95 px-3 py-2 text-xs leading-relaxed">
                <p className="line-clamp-4 whitespace-pre-wrap break-words">{subtitleLine}</p>
              </div>
            </div>
          ) : null}
        </div>

        <div
          className="z-20 shrink-0 pt-1"
          onMouseEnter={() => window.opengal.mate.setIgnoreMouse(false)}
          onMouseLeave={() => {
            if (locked && !drawerOpen) window.opengal.mate.setIgnoreMouse(true)
          }}
        >
          <ChatComposerBar compact />
        </div>
      </div>
    </div>
  )
}
