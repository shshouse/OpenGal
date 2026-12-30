import { recordPromptUsage, setGlobalContextWindow } from '@/features/chat/contextUsage'
import { getActiveRoleCard, setActiveRoleCard } from './activeCard'
import { interruptTTSWorker, startTTSWorker, stopTTSWorker } from '@/features/speech/ttsWorker'
import { interruptUIWorker, startUIWorker, stopUIWorker } from '@/features/speech/uiWorker'
import { startInitiative } from '@/features/speech/initiative'
import { setDirectorBudget } from '@/features/speech/directorWorker'
import { pipelineBus } from './pipelineBus'
import { useChatStore } from '@/features/chat/chatStore'
import { startASRBridge } from '@/features/speech/asrStore'
import { startSubtitleWorker, useSubtitleStore } from '@/features/speech/subtitles'
import { startSpokenLineBridge } from '@/features/speech/spokenLine'
import { subtitleText } from '@shared/dialogue/subtitles'
import { parsePerformance } from '@shared/dialogue/protocol'
import { startBargeInBridge } from './bargeIn'
import { startActivityBridge } from '@/features/pipeline/activityBridge'
import { useLogsStore } from '@/features/logs/logsStore'
import { useRoleStore } from '@/features/role/roleStore'
import { useRoleRuntimeStore } from '@/features/role/roleRuntimeStore'
import { useToolCallsStore } from '@/features/chat/toolCallsStore'

export { pipelineBus, setActiveRoleCard }
export type { MessageHandler } from './handlerChain'
export { HandlerChain } from './handlerChain'

function isMateWindowSurface(): boolean {
  return typeof window !== 'undefined' && window.location.hash === '#mate'
}

function summarize(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const record = payload as Record<string, unknown>
  const text = record.text ?? record.content ?? record.error
  if (typeof text === 'string') return text.slice(0, 120)
  const keys = Object.keys(record)
  return keys.length > 0 ? keys.join(',') : undefined
}

function installPipelineTrace(): () => void {
  const forced = typeof localStorage !== 'undefined' && localStorage.getItem('opengal:trace') === '1'
  if (!import.meta.env.DEV && !forced) return () => {}
  pipelineBus.setTracer(({ event, payload, listeners }) => {
    useLogsStore.getState().appendLocal(
      'debug',
      'pipeline',
      `${event} · ${listeners} listeners`,
      summarize(payload),
    )
  })
  return () => pipelineBus.setTracer(null)
}

export interface PipelineHandle {
  dispose: () => void
  abort: () => void
}

/** 主窗口未开启桌宠自动播报时，直接把表情/动作同步给可选展开的右侧立绘面板，0 语音合成开销 */
function startSilentVisualBridge(): () => void {
  return pipelineBus.on('llm:dialog', (msg) => {
    pipelineBus.emit('tts:output', {
      segmentId: msg.segmentId,
      roleId: msg.roleId,
      audioUrl: '',
      name: msg.name,
      text: msg.text,
      assetId: msg.assetId ?? '-1',
      emotion: msg.emotion,
      motion: msg.motion ?? msg.effect,
      effect: msg.effect,
      isSystem: false,
      isFinalSegment: true,
      turnStartedAt: msg.turnStartedAt,
    })
  })
}

function startMainSessionBridge(isMate: boolean): () => void {
  const offUserInput = pipelineBus.on('user:input', (input) => {
    const roleId = getActiveRoleCard()?.id ?? useRoleStore.getState().activeId
    if (!roleId) return
    void window.opengal.session
      .send({
        roleId,
        text: input.text,
        ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
        ...(input.systemPrompt ? { systemPrompt: input.systemPrompt } : {}),
        ...(input.clientId ? { clientId: input.clientId } : {}),
      })
      .then((res) => {
        if (!res.success) {
          useChatStore.getState().finishRemoteTurn(roleId, undefined, res.error ?? '发送失败')
        }
      })
      .catch((err: Error) => {
        useChatStore.getState().finishRemoteTurn(roleId, undefined, err.message)
      })
  })

  const offAbort = pipelineBus.on('pipeline:abort', () => {
    const roleId = getActiveRoleCard()?.id ?? useRoleStore.getState().activeId
    if (!roleId) return
    void window.opengal.session.abort(roleId).catch(() => {})
  })

  const offSessionEvent = window.opengal.session.onEvent((event) => {
    const activeRoleId = getActiveRoleCard()?.id ?? useRoleStore.getState().activeId
    switch (event.type) {
      case 'turn_start':
        if (event.roleId === activeRoleId) {
          useToolCallsStore.getState().clear()
          if (isMate) {
            interruptTTSWorker({ cancelRemote: false })
            interruptUIWorker()
          }
        }
        useChatStore.getState().beginRemoteTurn(event.roleId)
        break
      case 'message_committed':
        useChatStore.getState().upsertCommittedMessage(event.roleId, event.message)
        break
      case 'history_compacted':
        void useChatStore.getState().reloadSession(event.roleId)
        break
      case 'reasoning':
        if (event.roleId === activeRoleId) {
          pipelineBus.emit('llm:reasoning', {
            delta: event.delta,
            accumulated: event.accumulated,
          })
        }
        break
      case 'segment':
        if (event.roleId === activeRoleId) {
          useChatStore.getState().appendStreamingSegment({
            item: {
              text: event.text,
              emotion: event.emotion,
              action: event.motion,
            },
          })
          pipelineBus.emit('llm:dialog', {
            segmentId: event.segmentId,
            roleId: event.roleId,
            assistantClientId: event.assistantClientId,
            language: event.language,
            name: event.name,
            text: event.text,
            emotion: event.emotion,
            motion: event.motion,
            effect: event.motion,
            turnStartedAt: event.turnStartedAt,
          })
        }
        break
      case 'tool_call':
        if (event.roleId === activeRoleId) {
          useToolCallsStore.getState().add(event.record)
        }
        break
      case 'usage':
        if (event.roleId === activeRoleId) {
          recordPromptUsage(event.roleId, event.usage, event.rawEstimateTokens)
        }
        break
      case 'voice_saved':
        useChatStore
          .getState()
          .applySavedVoice(
            event.roleId,
            { dbId: event.dbId, clientId: event.clientId },
            event.voiceUrl,
            event.voiceRelPath,
            event.voiceDurationMs,
          )
        break
      case 'turn_done': {
        const toolsSnap =
          event.roleId === activeRoleId ? useToolCallsStore.getState().records : undefined
        useChatStore
          .getState()
          .finishRemoteTurn(
            event.roleId,
            event.message,
            event.ok ? null : (event.error ?? '对话请求失败'),
            toolsSnap,
          )
        if (event.roleId === activeRoleId) {
          pipelineBus.emit('llm:done', {
            ok: event.ok,
            error: event.error,
            displayText: event.displayText,
            ...(event.message?.clientId ? { assistantClientId: event.message.clientId } : {}),
          })
        }
        break
      }
      case 'turn_aborted':
        if (isMate && event.roleId === activeRoleId) {
          interruptTTSWorker({ cancelRemote: false })
          interruptUIWorker()
        }
        useChatStore.getState().finishRemoteTurn(event.roleId, undefined, null)
        break
    }
  })

  return () => {
    offUserInput()
    offAbort()
    offSessionEvent()
  }
}

function startMateBubbleBridge(): () => void {
  let text = ''
  let last = ''
  let shown: Array<{ id: string; text: string }> = []
  const push = (): void => {
    const state = useSubtitleStore.getState()
    const segments = shown.map((s) => state.records.flatMap((r) => r.segments).find((item) => item.id === s.id) ?? s)
    const t = (segments.length ? subtitleText(segments, state.preferences.mode) : text).trim()
    if (!t || t === last) return
    last = t
    window.opengal.mate.setBubble(t)
  }
  const offSegment = pipelineBus.on('tts:segmentStart', (msg) => {
    text += msg.text
    shown.push({ id: msg.segmentId ?? '', text: msg.text })
    push()
  })
  const reset = (): void => {
    text = ''
    last = ''
    shown = []
    window.opengal.mate.setBubble('')
  }
  const offUser = pipelineBus.on('user:input', reset)
  const offAbort = pipelineBus.on('pipeline:abort', reset)
  const offTranslation = useSubtitleStore.subscribe(push)
  return () => {
    offTranslation()
    offSegment()
    offUser()
    offAbort()
  }
}

function startRuntimePoolBridge(): () => void {
  const offChanged = window.opengal.runtime?.onChanged?.((snap) => {
    useRoleRuntimeStore.getState().hydrateSnapshot(snap)
  })
  const offSpeak = window.opengal.runtime?.onAutonomousSpeak?.((event) => {
    void useChatStore.getState().reloadSession(event.roleId)
    const activeCard = useRoleStore.getState().getActive()
    if (!activeCard || event.roleId !== activeCard.id) return
    const roleName = activeCard.displayName ?? activeCard.name
    const parsed = parsePerformance(event.rawLine ?? event.line)
    for (const seg of parsed.segments) {
      pipelineBus.emit('llm:dialog', {
        name: roleName,
        roleId: event.roleId,
        ...(event.clientId ? { assistantClientId: event.clientId } : {}),
        segmentId: crypto.randomUUID(),
        language: activeCard.language,
        turnStartedAt: event.ts,
        text: seg.text,
        emotion: seg.emotion ?? event.mood,
        motion: seg.motion,
        effect: seg.motion,
      })
    }
    if (parsed.segments.length > 0 && event.clientId) {
      pipelineBus.emit('llm:done', {
        ok: true,
        displayText: event.line,
        assistantClientId: event.clientId,
      })
    }
  })
  return () => {
    offChanged?.()
    offSpeak?.()
  }
}

export function startPipeline(): PipelineHandle {
  const isMate = isMateWindowSurface()
  const stopTrace = installPipelineTrace()
  const stopSubtitles = startSubtitleWorker()
  const stopActivity = startActivityBridge()
  void window.opengal.config.get().then((res) => {
    const cw = res.data?.llm?.contextWindow
    if (typeof cw === 'number' && cw > 0) setGlobalContextWindow(cw)
    const asr = res.data?.asr
    if (asr) setDirectorBudget(asr.directorInitiativePerHour, asr.directorCooldownSec * 1000)
  })

  // 仅桌宠窗口（#mate）自动执行流式 TTS 合成外放与常驻语音主动导演；主窗口默认纯文字按需点击播放
  let stopSilentVisual: (() => void) | null = null
  if (isMate) {
    startTTSWorker()
  } else {
    stopSilentVisual = startSilentVisualBridge()
  }
  startUIWorker()

  const stopSession = startMainSessionBridge(isMate)
  const stopBargeIn = isMate ? startBargeInBridge() : () => {}
  const stopASR = startASRBridge()
  const stopMateBubble = isMate ? startMateBubbleBridge() : () => {}
  const stopSpokenLine = startSpokenLineBridge()
  const stopInitiative = isMate ? startInitiative() : () => {}
  const stopRuntimePool = startRuntimePoolBridge()

  return {
    dispose: () => {
      stopRuntimePool()
      stopSession()
      stopTrace()
      stopActivity()
      stopInitiative()
      stopBargeIn()
      stopSubtitles()
      stopMateBubble()
      stopSpokenLine()
      stopASR()
      stopSilentVisual?.()
      if (isMate) stopTTSWorker()
      stopUIWorker()
    },
    abort: () => {
      pipelineBus.emit('pipeline:abort', undefined)
    },
  }
}
