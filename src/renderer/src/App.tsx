import * as React from 'react'
import { Moon, PanelRightClose, PanelRightOpen, Pause, Play, Plus, Trash2 } from 'lucide-react'
import { getErrorMessage } from '@shared/app/errors'
import { isRoleRunning } from '@shared/role/runtime'
import { normalizeSettingsTab, type AppViewName } from '@shared/ui/uiState'
import type { AppConfig, Live2DModelConfig, RoleMode } from '@shared/types'
import { ChatComposerBar } from '@/features/chat/ChatComposerBar'
import { ChatThread } from '@/features/chat/ChatThread'
import { ContextUsageIndicator } from '@/features/chat/ContextUsageIndicator'
import { LogsPanel } from '@/features/logs/LogsPanel'
import { RoleCreatorPanel } from '@/features/role/RoleCreatorPanel'
import { MainHeader } from '@/shell/MainHeader'
import { NavRail } from '@/shell/NavRail'
import { SecondarySidebar } from '@/shell/SecondarySidebar'
import { StageDrawer } from '@/shell/StageDrawer'
import { WindowControls } from '@/shell/WindowControls'
import { Button } from '@/components/ui/button'
import { RoleWorkshopPanel } from '@/features/workshop/RoleWorkshopPanel'
import { useASRStore } from '@/features/speech/asrStore'
import { useChatStore } from '@/features/chat/chatStore'
import { applyEmotion, getLive2DModel, setEyesClosed } from '@/stage/live2dBus'
import { mergeSavedTransform } from '@/stage/modelTransform'
import { startLogsBridge } from '@/features/logs/logsStore'
import { startPipeline } from '@/features/pipeline'
import { pipelineBus } from '@/features/pipeline/pipelineBus'
import { useRoleRuntimeStore } from '@/features/role/roleRuntimeStore'
import { useRoleStore } from '@/features/role/roleStore'
import { isSpeaking, stopDialogPlayback } from '@/features/speech/uiHandlers'
import { maybeGreet, useStartupStore } from '@/shell/startupStore'
import { useUIStateStore } from '@/shell/uiStateStore'
import { bindWorkshopUpdates } from '@/features/workshop/workshopStore'
import { cropImageHead, resolveRoleAvatarSrc, resolveRolePortraitSource } from '@/lib/avatar'
import { cn } from '@/lib/utils'

const MarketPage = React.lazy(() =>
  import('@/features/market/MarketPage').then((m) => ({ default: m.MarketPage })),
)
const SettingsCenter = React.lazy(() =>
  import('@/features/settings/SettingsCenter').then((m) => ({ default: m.SettingsCenter })),
)
const RoleStudio = React.lazy(() =>
  import('@/features/role/RoleStudio').then((m) => ({ default: m.RoleStudio })),
)

export default function App(): React.JSX.Element {
  const [config, setConfig] = React.useState<AppConfig | null>(null)
  const [model, setModel] = React.useState<Live2DModelConfig | null>(null)
  const [avatarUrl, setAvatarUrl] = React.useState<string | null>(null)
  const [avatarCacheByRole, setAvatarCacheByRole] = React.useState<Record<string, string>>({})
  const [workshopPreviewUrl, setWorkshopPreviewUrl] = React.useState<string | null>(null)
  const [view, setView] = React.useState<AppViewName>('chat')
  const [roleTab, setRoleTab] = React.useState('status')
  const [settingsTab, setSettingsTab] = React.useState('role')
  const [stageOpen, setStageOpen] = React.useState(false)
  const [workshopStageOpen, setWorkshopStageOpen] = React.useState(true)
  const [actionError, setActionError] = React.useState('')
  const [liveActivity, setLiveActivity] = React.useState('')
  const [avatarSource, setAvatarSource] = React.useState<{ roleId: string; url: string } | null>(null)
  const [avatarCaptureRequest, setAvatarCaptureRequest] = React.useState(0)
  const [lifePaused, setLifePaused] = React.useState(true)
  const lastMoodRef = React.useRef('')

  const uiStateLoaded = useUIStateStore((s) => s.loaded)
  const uiRestored = React.useRef(false)
  const roles = useRoleStore((s) => s.list)
  const loadRoles = useRoleStore((s) => s.loadRoles)
  const activeId = useRoleStore((s) => s.activeId)
  const activeCard = useRoleStore((s) => s.list.find((card) => card.id === s.activeId)) ?? null
  const runningById = useRoleRuntimeStore((s) => s.byId)
  const activeRunning = isRoleRunning(runningById, activeId)

  const stageVisible =
    (view === 'workshop' ? workshopStageOpen : stageOpen) &&
    (roles.length > 0 || view === 'workshop')

  React.useEffect(() => {
    void useUIStateStore.getState().load?.()
  }, [])

  React.useEffect(() => {
    if (!uiStateLoaded || uiRestored.current) return
    uiRestored.current = true
    const saved = useUIStateStore.getState().state
    if (saved.view) setView(saved.view === 'home' ? 'role' : saved.view)
    if (saved.roleTab) setRoleTab(saved.roleTab)
    if (saved.settingsTab) setSettingsTab(normalizeSettingsTab(saved.settingsTab))
    if (typeof saved.stageOpen === 'boolean') setStageOpen(saved.stageOpen)
  }, [uiStateLoaded])

  React.useEffect(() => {
    if (!uiRestored.current) return
    useUIStateStore.getState().patch?.({ view })
  }, [view])

  React.useEffect(() => {
    if (view === 'workshop') setWorkshopStageOpen(true)
  }, [view])

  React.useEffect(() => {
    const handle = startPipeline()
    const stopLogs = startLogsBridge()
    const stopWorkshop = bindWorkshopUpdates()
    return () => {
      stopWorkshop()
      stopLogs()
      handle.dispose()
    }
  }, [])

  React.useEffect(
    () =>
      window.opengal.role?.onOutfitChanged?.(() => {
        void useRoleStore.getState().loadRoles()
      }) ?? (() => {}),
    [],
  )

  React.useEffect(() => {
    void (async () => {
      if (!window.opengal.config?.get) return
      const [cfg, snap] = await Promise.all([
        window.opengal.config.get(),
        window.opengal.runtime?.snapshot?.().catch(() => null) ?? Promise.resolve(null),
      ])
      if (!cfg.success || !cfg.data) return
      setConfig(cfg.data)
      if (snap?.success && snap.data) {
        useRoleRuntimeStore.getState().hydrateSnapshot(snap.data)
      } else {
        useRoleRuntimeStore.getState().hydrate(cfg.data.runningRoles)
      }
      await useASRStore.getState().applySettings(cfg.data.asr).catch(() => {
        // ASR 初始化失败不阻断界面启动
      })
      if (!cfg.data.showLive2D) useStartupStore.getState().reportLive2d('skipped')
      await loadRoles(snap?.data?.focusedRoleId ?? cfg.data.activeRoleId)

      const loadedList = useRoleStore.getState().list
      if (loadedList.length === 0) {
        setView('create')
        return
      }

      const active = useRoleStore.getState().getActive()
      if (active) {
        const fromCard = await window.opengal.model.resolveFromCard(active.id)
        if (fromCard.success && fromCard.data) {
          setModel(mergeSavedTransform(fromCard.data, cfg.data.model))
          return
        }
      }
      if (cfg.data.model?.modelUrl) {
        setModel(cfg.data.model)
        return
      }
      const resolved = await window.opengal.model.resolveDefault()
      if (resolved.success && resolved.data) setModel(resolved.data)
    })()
  }, [loadRoles])

  React.useEffect(() => {
    if (!stageVisible || !config?.showLive2D) {
      useStartupStore.getState().reportLive2d('skipped', '立绘面板未展开')
    }
  }, [stageVisible, config?.showLive2D])

  const prevStageVisibleRef = React.useRef(stageVisible)
  React.useEffect(() => {
    const wasVisible = prevStageVisibleRef.current
    prevStageVisibleRef.current = stageVisible
    if (wasVisible && !stageVisible && getLive2DModel() !== null && isSpeaking()) {
      stopDialogPlayback()
    }
  }, [stageVisible])

  React.useEffect(() => {
    if (!activeId) return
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
      if (res.success && res.data) syncItem(res.data.roles[activeId])
    })
    const off = window.opengal.runtime?.onChanged?.((snap) => {
      syncItem(snap.roles[activeId])
    })
    return () => {
      off?.()
    }
  }, [activeId])

  React.useEffect(() => {
    setEyesClosed(!activeRunning)
    if (activeRunning) {
      if (useStartupStore.getState().phase !== 'awake') useStartupStore.getState().beginBoot()
      else void maybeGreet()
      return
    }
    pipelineBus.emit('pipeline:abort', undefined)
    void window.opengal.tts?.cancel?.()
  }, [activeId, activeRunning])

  React.useEffect(() => {
    if (!activeId || !window.opengal.model?.resolveFromCard) return
    void (async () => {
      const fromCard = await window.opengal.model.resolveFromCard(activeId)
      if (fromCard.success && fromCard.data) {
        const currentCfg = (await window.opengal.config.get()).data
        setModel(mergeSavedTransform(fromCard.data, currentCfg?.model))
      } else {
        const cfg = await window.opengal.config.get()
        if (cfg.data?.model?.modelUrl) setModel(cfg.data.model)
      }
    })()
  }, [activeId])

  const toggleStage = React.useCallback(() => {
    if (view === 'workshop') {
      setWorkshopStageOpen((prev) => !prev)
      return
    }
    setStageOpen((prev) => {
      const next = !prev
      useUIStateStore.getState().patch?.({ stageOpen: next })
      return next
    })
  }, [view])

  const requestAvatarSource = React.useCallback(() => {
    setStageOpen((prev) => {
      if (!prev) useUIStateStore.getState().patch?.({ stageOpen: true })
      return true
    })
    setAvatarCaptureRequest((value) => value + 1)
  }, [])

  const portraitSource = React.useMemo(() => resolveRolePortraitSource(activeCard), [activeCard])
  const cachedActiveAvatar = activeCard ? (avatarCacheByRole[activeCard.id] ?? null) : null
  React.useEffect(() => {
    setAvatarSource(null)
  }, [activeId])
  React.useEffect(() => {
    if (!activeCard) {
      setAvatarUrl(null)
      return
    }
    if (!portraitSource) {
      setAvatarUrl(cachedActiveAvatar)
      return
    }
    let cancelled = false
    setAvatarUrl(portraitSource.url)
    if (!portraitSource.needsHeadCrop) return () => { cancelled = true }
    void cropImageHead(portraitSource.url).then((cropped) => {
      if (!cancelled && cropped) {
        setAvatarUrl(cropped)
        setAvatarCacheByRole((prev) =>
          prev[activeCard.id] === cropped ? prev : { ...prev, [activeCard.id]: cropped },
        )
      }
    })
    return () => {
      cancelled = true
    }
  }, [activeCard, cachedActiveAvatar, portraitSource])

  // 为侧栏里的整图/差分立绘角色预裁头像，确保切换前也能直接展示头部肖像而非首字占位
  React.useEffect(() => {
    let cancelled = false
    for (const role of roles) {
      const source = resolveRolePortraitSource(role)
      if (!source || !source.needsHeadCrop) continue
      if (avatarCacheByRole[role.id]) continue
      void cropImageHead(source.url).then((cropped) => {
        if (!cancelled && cropped) {
          setAvatarCacheByRole((prev) =>
            prev[role.id] === cropped ? prev : { ...prev, [role.id]: cropped },
          )
        }
      })
    }
    return () => {
      cancelled = true
    }
  }, [avatarCacheByRole, roles])

  const saveConfig = React.useCallback(async (patch: Partial<AppConfig>): Promise<void> => {
    const res = await window.opengal.config.set(patch)
    if (!res.success || !res.data) throw new Error(res.error || '保存配置失败')
    setConfig(res.data)
    if (patch.asr) {
      try {
        await useASRStore.getState().applySettings(res.data.asr)
      } catch (error) {
        throw new Error(`设置已保存，但语音识别重载失败：${getErrorMessage(error)}`)
      }
    }
    if (patch.model) {
      setModel((prev) =>
        prev
          ? {
              ...prev,
              scale: patch.model?.scale ?? prev.scale,
              xRatio: patch.model?.xRatio ?? prev.xRatio,
              canvasYRatio: patch.model?.canvasYRatio ?? prev.canvasYRatio,
            }
          : prev,
      )
    }
  }, [])

  const handleStageTransformChange = React.useCallback(
    (next: { scale: number; xRatio: number; yRatio: number }) => {
      if (!model || !activeCard) return
      const transform = { scale: next.scale, xRatio: next.xRatio, yRatio: next.yRatio }
      void window.opengal.role
        .saveCard(activeCard.id, { persona: activeCard.persona, transform })
        .then((res) => {
          if (res.success) {
            setModel({ ...model, ...next, canvasYRatio: next.yRatio })
            void loadRoles(activeCard.id)
          }
        })
        .catch(() => {
          // 立绘拖拽保存失败时维持当前显示坐标
        })
    },
    [activeCard, loadRoles, model],
  )

  async function toggleRunningFor(roleId: string): Promise<void> {
    const nextRunning = !isRoleRunning(useRoleRuntimeStore.getState().byId, roleId)
    try {
      if (window.opengal.runtime?.setRunning) {
        const res = await window.opengal.runtime.setRunning(roleId, nextRunning)
        if (!res.success) throw new Error(res.error || '运行状态切换失败')
        if (res.data) useRoleRuntimeStore.getState().hydrateSnapshot(res.data)
      } else {
        const runningRoles = {
          ...useRoleRuntimeStore.getState().byId,
          [roleId]: nextRunning,
        }
        await saveConfig({ runningRoles })
        useRoleRuntimeStore.getState().setRunning(roleId, nextRunning)
      }
      setActionError('')
    } catch {
      setActionError('角色运行状态保存失败，请重试')
    }
  }

  async function switchActiveRole(roleId: string): Promise<void> {
    await useRoleStore.getState().setActive(roleId)
    void useChatStore.getState().reloadSession(roleId)
  }

  async function switchRoleMode(mode: RoleMode): Promise<void> {
    if (!activeCard) return
    const res = await window.opengal.runtime?.setMode?.(activeCard.id, mode)
    if (res && !res.success) {
      setActionError(res.error ?? '模式切换失败')
      return
    }
    await loadRoles(activeCard.id)
  }

  function selectRoleTab(tab: string): void {
    setRoleTab(tab)
    useUIStateStore.getState().patch?.({ roleTab: tab })
  }

  function selectSettingsTab(tab: string): void {
    const normalized = normalizeSettingsTab(tab)
    setSettingsTab(normalized)
    useUIStateStore.getState().patch?.({ settingsTab: normalized })
  }

  function openSettingsTab(tab: string): void {
    selectSettingsTab(tab)
    setView('settings')
  }

  const activeLabel = activeCard?.displayName ?? activeCard?.name ?? '未创建角色'
  const activeMode = activeCard?.mode ?? 'agent'
  const reserveMainControls = !stageVisible
  const resolvedAvatarUrl =
    avatarSource && activeCard && avatarSource.roleId === activeCard.id
      ? avatarSource.url
      : resolveRoleAvatarSrc(activeCard, avatarUrl ?? cachedActiveAvatar)

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-background text-foreground">
      <NavRail
        view={view}
        onNavigate={setView}
        activeRole={activeCard}
        activeRunning={activeRunning}
        avatarUrl={resolvedAvatarUrl}
        hasRoles={roles.length > 0}
        onOpenMate={() => void window.opengal.mate?.open?.()}
      />

      <SecondarySidebar
        view={view}
        roles={roles}
        activeRoleId={activeId}
        runningById={runningById}
        activeAvatarUrl={resolvedAvatarUrl}
        avatarByRole={avatarCacheByRole}
        activeActivity={liveActivity}
        roleTab={roleTab}
        settingsTab={settingsTab}
        onSelectRole={(roleId) => {
          void switchActiveRole(roleId)
          if (view === 'create') setView('chat')
        }}
        onCreateRole={() => setView('create')}
        onToggleRunning={(roleId) => void toggleRunningFor(roleId)}
        onSelectRoleTab={selectRoleTab}
        onSelectSettingsTab={selectSettingsTab}
      />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {actionError ? (
          <div role="alert" className="shrink-0 border-b bg-destructive/10 px-4 py-2 text-xs text-destructive">
            {actionError}
          </div>
        ) : null}

        <div className={view === 'chat' ? 'flex h-full min-w-0 flex-1 flex-col' : 'hidden'}>
          {activeCard ? (
            <>
              <MainHeader
                reserveWindowControls={reserveMainControls}
                actions={
                  <>
                    <div className="flex rounded-md border bg-background p-0.5">
                      <button
                        type="button"
                        onClick={() => void switchRoleMode('agent')}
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
                        onClick={() => void switchRoleMode('life')}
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

                    {activeRunning && activeMode === 'life' ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          void window.opengal.runtime?.setLifePaused?.(activeCard.id, !lifePaused)
                        }
                        title={lifePaused ? '开始自主生活' : '暂停自主循环'}
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                      >
                        {lifePaused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
                        {lifePaused ? '继续' : '暂停'}
                      </Button>
                    ) : null}

                    <Button
                      type="button"
                      variant={activeRunning ? 'outline' : 'default'}
                      size="sm"
                      onClick={() => void toggleRunningFor(activeCard.id)}
                      className="h-7 px-2 text-xs"
                    >
                      {activeRunning ? <Moon className="size-3.5" /> : <Play className="size-3.5" />}
                      {activeRunning ? '休息' : '唤醒'}
                    </Button>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => useChatStore.getState().clear()}
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <Trash2 className="size-3.5" />
                      清空
                    </Button>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={toggleStage}
                      title={stageOpen ? '收起角色立绘' : '展开角色立绘'}
                      aria-label={stageOpen ? '收起角色立绘' : '展开角色立绘'}
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                    >
                      {stageOpen ? (
                        <PanelRightClose className="size-3.5" />
                      ) : (
                        <PanelRightOpen className="size-3.5" />
                      )}
                      立绘
                    </Button>
                  </>
                }
              >
                <h1 className="truncate text-sm font-semibold">{activeLabel}</h1>
                <ContextUsageIndicator />
                <span className="hidden truncate text-xs text-muted-foreground xl:inline">
                  {!activeRunning
                    ? '休息中'
                    : liveActivity || (activeMode === 'life' && lifePaused ? '自主循环已暂停' : '')}
                </span>
              </MainHeader>

              <div className="min-h-0 flex-1">
                <ChatThread
                  roleLabel={activeLabel}
                  avatarUrl={
                    activeCard.performance.avatar && avatarSource?.roleId === activeCard.id
                      ? avatarSource.url
                      : resolvedAvatarUrl
                  }
                  avatarRegion={activeCard.performance.avatar}
                  roleColor={activeCard.color}
                />
              </div>
              <div className="shrink-0 border-t bg-background px-4 py-3">
                <div className="mx-auto w-full max-w-[820px]">
                  <ChatComposerBar />
                </div>
              </div>
            </>
          ) : (
            <>
              <MainHeader reserveWindowControls={reserveMainControls}>
                <h1 className="truncate text-sm font-semibold">对话</h1>
              </MainHeader>
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                <p className="text-sm font-medium">还没有创建角色</p>
                <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
                  先从本地已下载的角色卡或空白设定创建一个角色，她就会出现在你的桌面与工作台中。
                </p>
                <Button type="button" size="sm" onClick={() => setView('create')}>
                  <Plus className="size-4" />
                  立即创建角色
                </Button>
              </div>
            </>
          )}
        </div>

        {view === 'create' ? (
          <RoleCreatorPanel
            reserveWindowControls={reserveMainControls}
            onBack={roles.length > 0 ? () => setView('chat') : undefined}
            onRoleCreated={() => setView('chat')}
            onOpenWorkshop={() => setView('workshop')}
            onOpenMarket={() => setView('market')}
          />
        ) : null}

        {view === 'role' || view === 'home' ? (
          <React.Suspense fallback={null}>
            <RoleStudio
              role={activeCard}
              tab={roleTab}
              stageOpen={stageOpen}
              reserveWindowControls={reserveMainControls}
              onToggleStage={toggleStage}
              onClose={() => setView('create')}
              onRoleDeleted={() => {
                if (useRoleStore.getState().list.length === 0) setView('create')
                else setView('chat')
              }}
              onOpenDisplaySettings={() => openSettingsTab('display')}
              onOpenTtsSettings={() => openSettingsTab('tts')}
              onOpenModelSettings={() => openSettingsTab('llm')}
              avatarSrc={activeCard && avatarSource?.roleId === activeCard.id ? avatarSource.url : null}
              onRequestAvatarSrc={requestAvatarSource}
            />
          </React.Suspense>
        ) : null}

        {view === 'workshop' ? (
          <RoleWorkshopPanel
            stageOpen={workshopStageOpen}
            reserveWindowControls={reserveMainControls}
            onToggleStage={toggleStage}
            onPreviewPortraitChange={setWorkshopPreviewUrl}
            onRoleFinalized={() => setView('chat')}
          />
        ) : null}

        {view === 'market' ? (
          <React.Suspense fallback={null}>
            <MarketPage reserveWindowControls={reserveMainControls} />
          </React.Suspense>
        ) : null}

        {view === 'settings' ? (
          config ? (
            <React.Suspense fallback={null}>
              <SettingsCenter
                config={config}
                model={model}
                tab={settingsTab}
                reserveWindowControls={reserveMainControls}
                onSave={saveConfig}
              />
            </React.Suspense>
          ) : (
            <div className="flex h-full w-full flex-col bg-background">
              <MainHeader reserveWindowControls={reserveMainControls}>
                <h1 className="truncate text-sm font-semibold">设置</h1>
              </MainHeader>
            </div>
          )
        ) : null}

        {view === 'logs' ? <LogsPanel reserveWindowControls={reserveMainControls} /> : null}
      </main>

      {stageVisible ? (
        <StageDrawer
          activeCard={activeCard}
          model={model}
          activeRunning={activeRunning}
          activeMode={activeMode}
          lifePaused={lifePaused}
          liveActivity={liveActivity}
          previewPortraitUrl={view === 'workshop' ? workshopPreviewUrl : null}
          avatarCaptureRequest={avatarCaptureRequest}
          onClose={toggleStage}
          onTransformChange={handleStageTransformChange}
          onSnapshot={(dataUrl) => {
            setAvatarUrl(dataUrl)
            if (activeCard) {
              setAvatarCacheByRole((prev) => ({ ...prev, [activeCard.id]: dataUrl }))
            }
          }}
          onCapture={(url) => {
            if (activeCard) setAvatarSource({ roleId: activeCard.id, url })
          }}
          onSwitchMode={(mode) => void switchRoleMode(mode)}
          onToggleRunning={(roleId) => void toggleRunningFor(roleId)}
          onToggleLifePaused={() => {
            if (activeCard) {
              void window.opengal.runtime?.setLifePaused?.(activeCard.id, !lifePaused)
            }
          }}
          onSetOutfit={(roleId, outfitId) => void useRoleStore.getState().setOutfit(roleId, outfitId)}
        />
      ) : null}

      <WindowControls />
    </div>
  )
}
