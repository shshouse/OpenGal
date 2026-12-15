import type { LLMDialogMessage, TTSOutputMessage } from '@shared/dialogue/messages'
import { useLogsStore } from '@/features/logs/logsStore'
import { pipelineBus } from '@/features/pipeline/pipelineBus'
import { getErrorMessage } from '@shared/app/errors'
import { encodeSegmentsToRoleVoiceArchive } from './opusEncoder'

let bound = false
let unsubscribers: Array<() => void> = []
let queue: Array<LLMDialogMessage> = []
let processing = false
let drainGen = 0
let hasWarnedThisSession = false
let lastWarnedMessage = ''
let tracedTurn = 0
let firstTtsStartLogged = false
let firstTtsEndLogged = false

interface PendingTurnAudio {
  roleId: string
  clientId: string
  llmDone: boolean
  chunks: Array<{ audio: Uint8Array; mimeType: string }>
}

let pendingTurnAudio: PendingTurnAudio | null = null

function logLatency(stage: string, start: number): void {
  useLogsStore
    .getState()
    .appendLocal('info', 'latency', `${stage} +${Math.round(performance.now() - start)}ms`)
}

function reportTTSError(message: string): void {
  if (hasWarnedThisSession && message === lastWarnedMessage) return
  hasWarnedThisSession = true
  lastWarnedMessage = message
  useLogsStore.getState().appendLocal('warn', 'tts-worker', `语音合成失败: ${message}`)
}

async function flushPendingTurnAudioIfReady(): Promise<void> {
  if (!pendingTurnAudio || !pendingTurnAudio.llmDone || processing || queue.length > 0) return
  const snap = pendingTurnAudio
  pendingTurnAudio = null
  if (snap.chunks.length === 0 || !window.opengal?.tts?.saveVoice) return
  try {
    const encoded = await encodeSegmentsToRoleVoiceArchive(snap.chunks)
    if (!encoded) return
    await window.opengal.tts.saveVoice({
      roleId: snap.roleId,
      clientId: snap.clientId,
      audio: encoded.bytes,
      ext: encoded.ext,
      durationMs: encoded.durationMs,
    })
  } catch {
    // 语音归档失败不阻断实时桌宠播放
  }
}

function clearQueue(): void {
  queue = []
  pendingTurnAudio = null
  cancelSilentSleep()
  useLogsStore.getState().appendLocal('info', 'tts-worker', 'TTS 队列已清空')
}

export function isTTSBusy(): boolean {
  return processing || queue.length > 0
}

export function startTTSWorker(): () => void {
  if (bound) return stopTTSWorker
  bound = true

  const offDialog = pipelineBus.on('llm:dialog', (msg) => {
    queue.push(msg)
    void drainQueue()
  })

  const offDone = pipelineBus.on('llm:done', (msg) => {
    if (msg.ok && pendingTurnAudio) {
      pendingTurnAudio.llmDone = true
      void flushPendingTurnAudioIfReady()
    } else {
      pendingTurnAudio = null
    }
  })

  const offAbort = pipelineBus.on('pipeline:abort', () => {
    clearQueue()
    drainGen++
    void window.opengal.tts.cancel().catch(() => {})
  })

  const offUserInput = pipelineBus.on('user:input', () => {
    clearQueue()
    drainGen++
    void window.opengal.tts.cancel().catch(() => {})
  })

  unsubscribers = [offDialog, offDone, offAbort, offUserInput]
  return stopTTSWorker
}

export function stopTTSWorker(): void {
  drainGen++
  queue = []
  pendingTurnAudio = null
  cancelSilentSleep()
  void window.opengal.tts.cancel().catch(() => {})
  for (const off of unsubscribers) off()
  unsubscribers = []
  bound = false
}

async function drainQueue(): Promise<void> {
  if (processing) return
  processing = true
  const gen = drainGen
  try {
    while (queue.length > 0) {
      if (gen !== drainGen) return
      const msg = queue.shift()!
      if (msg.turnStartedAt && msg.turnStartedAt !== tracedTurn) {
        tracedTurn = msg.turnStartedAt
        firstTtsStartLogged = false
        firstTtsEndLogged = false
      }
      if (!firstTtsStartLogged && msg.turnStartedAt) {
        firstTtsStartLogged = true
        logLatency('ttsStart', msg.turnStartedAt)
      }
      const out = await synthesize(msg)
      if (!firstTtsEndLogged && msg.turnStartedAt) {
        firstTtsEndLogged = true
        logLatency('ttsEnd', msg.turnStartedAt)
      }
      if (gen !== drainGen) return
      pipelineBus.emit('tts:output', out)
      if (!out.audioUrl && out.text) {
        await sleepSilentSegment(out.text)
      }
    }
  } finally {
    processing = false
    if (queue.length > 0) {
      void drainQueue()
    } else {
      void flushPendingTurnAudioIfReady()
    }
  }
}

let silentTimer: ReturnType<typeof setTimeout> | null = null
let silentResolve: (() => void) | null = null

function sleepSilentSegment(text: string): Promise<void> {
  const estimated = Math.min(12000, Math.max(1800, text.length * 250))
  return new Promise((resolve) => {
    silentResolve = resolve
    silentTimer = setTimeout(() => {
      silentTimer = null
      silentResolve = null
      resolve()
    }, estimated)
  })
}

function cancelSilentSleep(): void {
  if (silentTimer) clearTimeout(silentTimer)
  silentTimer = null
  const resolve = silentResolve
  silentResolve = null
  resolve?.()
}

async function synthesize(msg: LLMDialogMessage): Promise<TTSOutputMessage> {
  const speech = (msg.text || '').trim()
  if (!speech) {
    return {
      segmentId: msg.segmentId,
      roleId: msg.roleId,
      audioUrl: '',
      name: msg.name,
      text: msg.text || '',
      assetId: msg.assetId ?? '-1',
      emotion: msg.emotion,
      motion: msg.motion,
      effect: msg.effect,
      isSystem: false,
      isFinalSegment: true,
      turnStartedAt: msg.turnStartedAt,
    }
  }

  let audioUrl = ''
  try {
    const result = await window.opengal.tts.speak({
      text: speech,
      ...(msg.emotion ? { emotion: msg.emotion } : {}),
      roleCardId: msg.roleId,
    })
    if (result.success && result.data) {
      if (!result.data.skipped) {
        audioUrl = URL.createObjectURL(new Blob([result.data.audio], { type: result.data.mimeType }))
        if (msg.roleId && msg.assistantClientId && result.data.audio.byteLength > 0) {
          if (!pendingTurnAudio || pendingTurnAudio.clientId !== msg.assistantClientId) {
            pendingTurnAudio = {
              roleId: msg.roleId,
              clientId: msg.assistantClientId,
              llmDone: false,
              chunks: [],
            }
          }
          pendingTurnAudio.chunks.push({
            audio: result.data.audio,
            mimeType: result.data.mimeType,
          })
        }
      }
      hasWarnedThisSession = false
    } else if (result.error && !/disabled/i.test(result.error)) {
      reportTTSError(result.error)
    }
  } catch (err) {
    reportTTSError(getErrorMessage(err))
  }

  return {
    segmentId: msg.segmentId,
    roleId: msg.roleId,
    audioUrl,
    name: msg.name,
    text: msg.text,
    assetId: msg.assetId ?? '-1',
    emotion: msg.emotion,
    motion: msg.motion,
    effect: msg.effect,
    isSystem: false,
    isFinalSegment: true,
    turnStartedAt: msg.turnStartedAt,
  }
}
