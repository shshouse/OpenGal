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

const MAX_TRACKED_TURNS = 16
const SPOKEN_TEXT_RE = /[\p{L}\p{N}]/u

interface PendingTurnAudio {
  roleId: string
  clientId: string
  pendingSegments: number
  incomplete: boolean
  llmDone: boolean
  chunks: Array<{ audio: Uint8Array; mimeType: string }>
}

const pendingTurns = new Map<string, PendingTurnAudio>()
let latestTurnClientId: string | null = null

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

async function maybeFlushTurnAudio(turn: PendingTurnAudio): Promise<void> {
  if (!turn.llmDone || turn.pendingSegments > 0) return
  if (pendingTurns.get(turn.clientId) !== turn) return
  pendingTurns.delete(turn.clientId)
  if (latestTurnClientId === turn.clientId) latestTurnClientId = null
  if (turn.incomplete || turn.chunks.length === 0 || !window.opengal?.tts?.saveVoice) return
  try {
    const encoded = await encodeSegmentsToRoleVoiceArchive(turn.chunks)
    if (!encoded) return
    await window.opengal.tts.saveVoice({
      roleId: turn.roleId,
      clientId: turn.clientId,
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
  pendingTurns.clear()
  latestTurnClientId = null
  cancelSilentSleep()
  useLogsStore.getState().appendLocal('info', 'tts-worker', 'TTS 队列已清空')
}

export function interruptTTSWorker(options?: { cancelRemote?: boolean }): void {
  clearQueue()
  drainGen++
  if (options?.cancelRemote !== false) {
    void window.opengal.tts.cancel().catch(() => {})
  }
}

export function isTTSBusy(): boolean {
  return processing || queue.length > 0
}

export function startTTSWorker(): () => void {
  if (bound) return stopTTSWorker
  bound = true

  const offDialog = pipelineBus.on('llm:dialog', (msg) => {
    const speech = (msg.text || '').trim()
    if (speech && msg.roleId && msg.assistantClientId) {
      let turn = pendingTurns.get(msg.assistantClientId)
      if (!turn) {
        if (pendingTurns.size >= MAX_TRACKED_TURNS) {
          const oldestKey = pendingTurns.keys().next().value
          if (oldestKey !== undefined) {
            pendingTurns.delete(oldestKey)
            if (latestTurnClientId === oldestKey) latestTurnClientId = null
          }
        }
        turn = {
          roleId: msg.roleId,
          clientId: msg.assistantClientId,
          pendingSegments: 0,
          incomplete: false,
          llmDone: false,
          chunks: [],
        }
        pendingTurns.set(msg.assistantClientId, turn)
      }
      turn.pendingSegments += 1
      latestTurnClientId = msg.assistantClientId
    }
    queue.push(msg)
    void drainQueue()
  })

  const offDone = pipelineBus.on('llm:done', (msg) => {
    const targetId = msg.assistantClientId ?? latestTurnClientId
    if (!targetId) return
    const turn = pendingTurns.get(targetId)
    if (!turn) return
    if (!msg.ok) {
      pendingTurns.delete(targetId)
      if (latestTurnClientId === targetId) latestTurnClientId = null
      return
    }
    turn.llmDone = true
    void maybeFlushTurnAudio(turn)
  })

  const offAbort = pipelineBus.on('pipeline:abort', () => {
    interruptTTSWorker()
  })

  const offUserInput = pipelineBus.on('user:input', () => {
    interruptTTSWorker()
  })

  unsubscribers = [offDialog, offDone, offAbort, offUserInput]
  return stopTTSWorker
}

export function stopTTSWorker(): void {
  drainGen++
  queue = []
  pendingTurns.clear()
  latestTurnClientId = null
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
      const out = await synthesize(msg, gen)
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

async function synthesize(msg: LLMDialogMessage, gen: number): Promise<TTSOutputMessage> {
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
  let chunkRecorded = false
  let wasSkipped = false
  try {
    const result = await window.opengal.tts.speak({
      text: speech,
      ...(msg.emotion ? { emotion: msg.emotion } : {}),
      roleCardId: msg.roleId,
    })
    if (gen === drainGen) {
      if (result.success && result.data) {
        if (result.data.skipped) {
          wasSkipped = true
        } else {
          audioUrl = URL.createObjectURL(new Blob([result.data.audio], { type: result.data.mimeType }))
          if (msg.roleId && msg.assistantClientId && result.data.audio.byteLength > 0) {
            const turn = pendingTurns.get(msg.assistantClientId)
            if (turn) {
              turn.chunks.push({
                audio: result.data.audio,
                mimeType: result.data.mimeType,
              })
              chunkRecorded = true
            }
          }
        }
        hasWarnedThisSession = false
      } else if (result.error && !/disabled/i.test(result.error)) {
        reportTTSError(result.error)
      }
    }
  } catch (err) {
    if (gen === drainGen) {
      reportTTSError(getErrorMessage(err))
    }
  } finally {
    if (gen === drainGen && msg.roleId && msg.assistantClientId) {
      const turn = pendingTurns.get(msg.assistantClientId)
      if (turn) {
        if (!chunkRecorded && (wasSkipped || SPOKEN_TEXT_RE.test(speech))) {
          turn.incomplete = true
        }
        turn.pendingSegments = Math.max(0, turn.pendingSegments - 1)
        void maybeFlushTurnAudio(turn)
      }
    }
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
