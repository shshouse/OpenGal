import { create } from 'zustand'
import { groupSpeechSegmentsByEmotion } from '@shared/dialogue/protocol'
import { getErrorMessage } from '@shared/app/errors'
import { useLogsStore } from '@/features/logs/logsStore'
import { pipelineBus } from '@/features/pipeline/pipelineBus'
import { encodeSegmentsToRoleVoiceArchive } from './opusEncoder'

interface VoiceBubbleState {
  activeKey: string | null
  status: 'idle' | 'synthesizing' | 'playing'
  errorText: string | null
}

export const useVoiceBubbleStore = create<VoiceBubbleState>(() => ({
  activeKey: null,
  status: 'idle',
  errorText: null,
}))

let currentAudio: HTMLAudioElement | null = null
let currentBlobUrl: string | null = null
let activeGen = 0

export function stopBubbleVoice(): void {
  activeGen++
  const prevKey = useVoiceBubbleStore.getState().activeKey
  if (currentAudio) {
    try {
      currentAudio.pause()
      currentAudio.src = ''
    } catch {
      /* ignore */
    }
    currentAudio = null
  }
  if (currentBlobUrl) {
    URL.revokeObjectURL(currentBlobUrl)
    currentBlobUrl = null
  }
  if (prevKey) {
    pipelineBus.emit('tts:playback', { speaking: false })
  }
  useVoiceBubbleStore.setState({ activeKey: null, status: 'idle', errorText: null })
}

function playAudioUrl(url: string, key: string, roleId: string, gen: number, isBlob = false): void {
  if (gen !== activeGen) {
    if (isBlob) URL.revokeObjectURL(url)
    return
  }
  if (isBlob) currentBlobUrl = url
  const el = new Audio(url)
  currentAudio = el
  useVoiceBubbleStore.setState({ activeKey: key, status: 'playing', errorText: null })
  pipelineBus.emit('tts:playback', { speaking: true, roleId })

  const finish = (): void => {
    if (gen !== activeGen) return
    currentAudio = null
    if (currentBlobUrl) {
      URL.revokeObjectURL(currentBlobUrl)
      currentBlobUrl = null
    }
    pipelineBus.emit('tts:playback', { speaking: false, roleId })
    useVoiceBubbleStore.setState({ activeKey: null, status: 'idle' })
  }

  el.addEventListener('ended', finish, { once: true })
  el.addEventListener(
    'error',
    () => {
      finish()
      useLogsStore.getState().appendLocal('warn', 'voice-bubble', '本地语音播放失败')
    },
    { once: true },
  )
  void el.play().catch(() => {
    finish()
  })
}

export async function toggleBubbleVoice(input: {
  key: string
  roleId: string
  dbId?: number
  clientId?: string
  plainText: string
  rawPerformance?: string
  emotion?: string
  existingVoiceUrl?: string
}): Promise<void> {
  const cur = useVoiceBubbleStore.getState()
  if (cur.activeKey === input.key && cur.status !== 'idle') {
    stopBubbleVoice()
    return
  }

  stopBubbleVoice()
  const myGen = ++activeGen

  // 已有本地落盘 .ogg 语音：0 合成延迟直接秒播
  if (input.existingVoiceUrl) {
    playAudioUrl(input.existingVoiceUrl, input.key, input.roleId, myGen, false)
    return
  }

  useVoiceBubbleStore.setState({ activeKey: input.key, status: 'synthesizing', errorText: null })

  try {
    const grouped = groupSpeechSegmentsByEmotion(
      input.rawPerformance?.trim() || input.plainText,
      input.emotion,
    )
    const segments =
      grouped.length > 0
        ? grouped
        : [{ text: input.plainText, emotion: input.emotion }]

    const audioChunks: Array<{ audio: Uint8Array; mimeType: string }> = []
    let currentEmo = input.emotion
    for (const seg of segments) {
      if (myGen !== activeGen) return
      const text = seg.text.trim()
      if (seg.emotion) currentEmo = seg.emotion
      if (!text) continue
      const res = await window.opengal.tts.speak({
        text,
        ...(currentEmo ? { emotion: currentEmo } : {}),
        roleCardId: input.roleId,
      })
      if (!res.success || !res.data || res.data.skipped || res.data.audio.byteLength === 0) {
        const reason = res.error || '当前未开启语音合成服务，请先在设置中启用语音'
        throw new Error(reason)
      }
      audioChunks.push({ audio: res.data.audio, mimeType: res.data.mimeType })
    }

    if (myGen !== activeGen) return
    const encoded = await encodeSegmentsToRoleVoiceArchive(audioChunks)
    if (!encoded) throw new Error('未能生成有效的语音数据')

    let playUrl = ''
    let isTempBlob = false
    if (window.opengal.tts.saveVoice) {
      const saved = await window.opengal.tts.saveVoice({
        roleId: input.roleId,
        ...(typeof input.dbId === 'number' ? { dbId: input.dbId } : {}),
        ...(input.clientId ? { clientId: input.clientId } : {}),
        audio: encoded.bytes,
        ext: encoded.ext,
        durationMs: encoded.durationMs,
      })
      if (saved.success && saved.data?.voiceUrl) {
        playUrl = saved.data.voiceUrl
      }
    }
    if (!playUrl) {
      playUrl = URL.createObjectURL(new Blob([encoded.bytes], { type: encoded.mimeType }))
      isTempBlob = true
    }

    playAudioUrl(playUrl, input.key, input.roleId, myGen, isTempBlob)
  } catch (err) {
    if (myGen !== activeGen) return
    const msg = getErrorMessage(err)
    useLogsStore.getState().appendLocal('warn', 'voice-bubble', `点击语音合成失败: ${msg}`)
    useVoiceBubbleStore.setState({ activeKey: input.key, status: 'idle', errorText: msg })
  }
}
