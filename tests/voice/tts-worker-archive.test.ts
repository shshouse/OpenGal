import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeMonoFloat32AsWav } from '@shared/speech/oggOpusMuxer'
import type { RoleSessionEvent } from '@shared/dialogue/messages'
import type { AutonomousSpeakPayload, RoleCardEntry } from '@shared/types'

interface PendingSpeakCall {
  request: { text: string; emotion?: string; roleCardId?: string }
  resolve: (value: {
    success: boolean
    data?: { audio: Uint8Array; mimeType: string; skipped?: boolean }
    error?: string
  }) => void
}

interface SavedVoiceCall {
  roleId: string
  clientId?: string
  dbId?: number
  audio: Uint8Array
  ext?: 'ogg' | 'wav'
  durationMs?: number
}

const activeRoleCard: RoleCardEntry = {
  id: 'kaltsit',
  name: '凯尔希',
  displayName: "凯尔希 Kal'tsit",
  language: 'ja',
  mode: 'life',
  windowMode: 'mate',
  rootPath: '/roles/kaltsit',
  folderName: 'kaltsit',
  performance: { mode: 'none' },
  persona: { description: '罗德岛医疗部门负责人', personality: '冷静' },
}

const state = vi.hoisted(() => ({
  speakCalls: [] as PendingSpeakCall[],
  savedVoices: [] as SavedVoiceCall[],
  autonomousHandler: null as ((payload: AutonomousSpeakPayload) => void) | null,
  sessionHandler: null as ((event: RoleSessionEvent) => void) | null,
}))

vi.mock('@/features/logs/logsStore', () => ({
  useLogsStore: { getState: () => ({ appendLocal: () => {} }) },
}))
vi.mock('@/features/role/roleStore', () => ({
  useRoleStore: {
    getState: () => ({
      activeId: 'kaltsit',
      getActive: () => activeRoleCard,
    }),
  },
}))
vi.mock('@/features/role/roleRuntimeStore', () => ({
  useRoleRuntimeStore: { getState: () => ({ hydrateSnapshot: () => {} }) },
}))
vi.mock('@/features/chat/chatStore', () => ({
  useChatStore: {
    getState: () => ({
      sessionId: 'kaltsit',
      isSending: false,
      messages: [],
      reloadSession: async () => {},
      beginRemoteTurn: () => {},
      upsertCommittedMessage: () => {},
      finishRemoteTurn: () => {},
      appendStreamingSegment: () => {},
      applySavedVoice: () => {},
    }),
  },
}))
vi.mock('@/features/chat/toolCallsStore', () => ({
  useToolCallsStore: {
    getState: () => ({ records: [], clear: () => {}, add: () => {} }),
    subscribe: () => () => {},
  },
}))
vi.mock('@/stage/live2dBus', () => ({
  getLive2DModel: () => null,
  applyEmotion: () => {},
  notePerformanceActivity: () => {},
  playMotionGroup: () => {},
}))

function makeTestWav(durationSamples = 8_000): Uint8Array {
  const pcm = new Float32Array(durationSamples)
  for (let i = 0; i < pcm.length; i++) {
    pcm[i] = Math.sin((2 * Math.PI * 440 * i) / 32_000) * 0.25
  }
  return encodeMonoFloat32AsWav(pcm, 32_000)
}

async function flushAsync(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

describe('桌宠实时 TTS 播放后的聊天气泡语音归档', () => {
  beforeEach(() => {
    state.speakCalls.length = 0
    state.savedVoices.length = 0
    state.autonomousHandler = null
    state.sessionHandler = null

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:opengal-test-audio')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.stubGlobal(
      'Audio',
      class FakeAudio extends EventTarget {
        play(): Promise<void> {
          queueMicrotask(() => {
            this.dispatchEvent(new Event('playing'))
            this.dispatchEvent(new Event('ended'))
          })
          return Promise.resolve()
        }
        pause(): void {}
      },
    )
    vi.stubGlobal('window', {
      location: { hash: '#mate' },
      opengal: {
        config: {
          get: async () => ({ success: true, data: { llm: { contextWindow: 128000 } } }),
        },
        tts: {
          speak: (request: PendingSpeakCall['request']) =>
            new Promise((resolve) => {
              state.speakCalls.push({ request, resolve })
            }),
          saveVoice: async (payload: SavedVoiceCall) => {
            state.savedVoices.push(payload)
            return {
              success: true,
              data: {
                voiceUrl: `opengal-role://kaltsit/voices/${payload.clientId ?? 'unknown'}.ogg`,
                voiceRelPath: `voices/${payload.clientId ?? 'unknown'}.ogg`,
                voiceDurationMs: payload.durationMs,
              },
            }
          },
          cancel: async () => {},
        },
        session: {
          send: async () => ({ success: true, data: { turnId: 't1' } }),
          abort: async () => ({ success: true }),
          onEvent: (cb: (event: RoleSessionEvent) => void) => {
            state.sessionHandler = cb
            return () => {
              state.sessionHandler = null
            }
          },
        },
        mate: {
          setBubble: () => {},
          emitPerformance: () => {},
        },
        asr: {
          onSpeechStart: () => () => {},
          onPartial: () => () => {},
          onFinal: () => () => {},
          onStatus: () => () => {},
        },
        runtime: {
          onChanged: () => () => {},
          onAutonomousSpeak: (cb: (payload: AutonomousSpeakPayload) => void) => {
            state.autonomousHandler = cb
            return () => {
              state.autonomousHandler = null
            }
          },
        },
      },
    })
  })

  afterEach(async () => {
    const { stopTTSWorker } = await import('@/features/speech/ttsWorker')
    const { pipelineBus } = await import('@/features/pipeline/pipelineBus')
    stopTTSWorker()
    pipelineBus.clearAll()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('LLM 流在首句 TTS 合成返回前提前结束（llm:done 早于 tts.speak 完成）时，仍完整归档整轮语音', async () => {
    const { pipelineBus } = await import('@/features/pipeline/pipelineBus')
    const { startTTSWorker } = await import('@/features/speech/ttsWorker')
    startTTSWorker()

    pipelineBus.emit('llm:dialog', {
      segmentId: 'seg-1',
      roleId: 'kaltsit',
      assistantClientId: 'a:turn-1',
      name: '凯尔希',
      text: '今は見えていない。',
    })
    pipelineBus.emit('llm:dialog', {
      segmentId: 'seg-2',
      roleId: 'kaltsit',
      assistantClientId: 'a:turn-1',
      name: '凯尔希',
      text: 'ドクターが画面をこちらに向けてくれれば、見える。',
    })

    expect(state.speakCalls).toHaveLength(1)

    // LLM 流先于首句本地 TTS 推理结束
    pipelineBus.emit('llm:done', {
      ok: true,
      displayText: '今は見えていない。ドクターが画面をこちらに向けてくれれば、見える。',
    })

    state.speakCalls[0]!.resolve({
      success: true,
      data: { audio: makeTestWav(8_000), mimeType: 'audio/wav' },
    })
    await flushAsync()

    expect(state.speakCalls).toHaveLength(2)
    expect(state.savedVoices).toHaveLength(0)

    state.speakCalls[1]!.resolve({
      success: true,
      data: { audio: makeTestWav(12_000), mimeType: 'audio/wav' },
    })
    await flushAsync()

    expect(state.savedVoices).toHaveLength(1)
    expect(state.savedVoices[0]?.roleId).toBe('kaltsit')
    expect(state.savedVoices[0]?.clientId).toBe('a:turn-1')
    expect(state.savedVoices[0]?.audio.byteLength).toBeGreaterThan(44)
    expect(state.savedVoices[0]?.durationMs).toBeGreaterThanOrEqual(600)
  })

  it('主窗口连续发起多轮对话（#mate 未触发本地 user:input）且每轮 llm:done 早于 TTS 完成时，每轮各自独立归档', async () => {
    const { pipelineBus } = await import('@/features/pipeline/pipelineBus')
    const { startTTSWorker } = await import('@/features/speech/ttsWorker')
    startTTSWorker()

    pipelineBus.emit('llm:dialog', {
      segmentId: 't1-s1',
      roleId: 'kaltsit',
      assistantClientId: 'a:turn-1',
      name: '凯尔希',
      text: '医療記録の整理だ。',
    })
    pipelineBus.emit('llm:done', { ok: true, displayText: '医療記録の整理だ。' })
    state.speakCalls[0]!.resolve({
      success: true,
      data: { audio: makeTestWav(8_000), mimeType: 'audio/wav' },
    })
    await flushAsync()

    pipelineBus.emit('llm:dialog', {
      segmentId: 't2-s1',
      roleId: 'kaltsit',
      assistantClientId: 'a:turn-2',
      name: '凯尔希',
      text: '画面を見せてもらえるなら、見える。',
    })
    pipelineBus.emit('llm:done', { ok: true, displayText: '画面を見せてもらえるなら、見える。' })
    state.speakCalls[1]!.resolve({
      success: true,
      data: { audio: makeTestWav(8_000), mimeType: 'audio/wav' },
    })
    await flushAsync()

    expect(state.savedVoices.map((item) => item.clientId)).toEqual(['a:turn-1', 'a:turn-2'])
  })

  it('多句回复中途被取消（后续分句返回 skipped）时，不归档残缺的半截语音', async () => {
    vi.useFakeTimers()
    try {
      const { pipelineBus } = await import('@/features/pipeline/pipelineBus')
      const { startTTSWorker } = await import('@/features/speech/ttsWorker')
      startTTSWorker()

      pipelineBus.emit('llm:dialog', {
        segmentId: 'c-1',
        roleId: 'kaltsit',
        assistantClientId: 'a:turn-cancelled',
        name: '凯尔希',
        text: '第一句已经合成完成。',
      })
      pipelineBus.emit('llm:dialog', {
        segmentId: 'c-2',
        roleId: 'kaltsit',
        assistantClientId: 'a:turn-cancelled',
        name: '凯尔希',
        text: '第二句在主进程被新轮次取消。',
      })

      state.speakCalls[0]!.resolve({
        success: true,
        data: { audio: makeTestWav(8_000), mimeType: 'audio/wav' },
      })
      await vi.advanceTimersByTimeAsync(10)

      pipelineBus.emit('llm:done', {
        ok: true,
        displayText: '第一句已经合成完成。第二句在主进程被新轮次取消。',
      })

      state.speakCalls[1]!.resolve({
        success: true,
        data: { audio: new Uint8Array(), mimeType: '', skipped: true },
      })
      await vi.advanceTimersByTimeAsync(15_000)

      expect(state.savedVoices).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('Life 模式角色自主开口（onAutonomousSpeak）外放完成后，同样归档语音供聊天气泡重播', async () => {
    const { startPipeline } = await import('@/features/pipeline')
    const handle = startPipeline()
    try {
      expect(state.autonomousHandler).not.toBeNull()
      state.autonomousHandler!({
        roleId: 'kaltsit',
        line: '記録の整理が終わった。少し休憩しよう。',
        rawLine: '<e:neutral> 記録の整理が終わった。少し休憩しよう。',
        clientId: 'life:kaltsit:1798462000000',
        mood: 'neutral',
        activity: '整理医疗记录',
        ts: 1798462000000,
      })

      await flushAsync()
      expect(state.speakCalls.length).toBeGreaterThanOrEqual(1)

      while (state.speakCalls.length > 0) {
        const next = state.speakCalls.shift()!
        next.resolve({
          success: true,
          data: { audio: makeTestWav(8_000), mimeType: 'audio/wav' },
        })
        await flushAsync()
      }

      expect(state.savedVoices).toHaveLength(1)
      expect(state.savedVoices[0]?.roleId).toBe('kaltsit')
      expect(state.savedVoices[0]?.clientId).toBe('life:kaltsit:1798462000000')
    } finally {
      handle.dispose()
    }
  })

  it('主窗口发起新轮次广播 turn_start 时，清空桌宠未合成完的旧分句且正常归档新轮次语音', async () => {
    const { startPipeline } = await import('@/features/pipeline')
    const handle = startPipeline()
    try {
      expect(state.sessionHandler).not.toBeNull()

      state.sessionHandler!({
        type: 'turn_start',
        roleId: 'kaltsit',
        turnId: 'turn-old',
        turnStartedAt: 1000,
      })
      state.sessionHandler!({
        type: 'segment',
        roleId: 'kaltsit',
        turnId: 'turn-old',
        segmentId: 'old-1',
        name: '凯尔希',
        language: 'ja',
        text: '旧轮次第一句。',
        turnStartedAt: 1000,
        assistantClientId: 'a:old',
      })
      state.sessionHandler!({
        type: 'segment',
        roleId: 'kaltsit',
        turnId: 'turn-old',
        segmentId: 'old-2',
        name: '凯尔希',
        language: 'ja',
        text: '旧轮次尚未轮到合成的第二句。',
        turnStartedAt: 1000,
        assistantClientId: 'a:old',
      })
      state.sessionHandler!({
        type: 'turn_done',
        roleId: 'kaltsit',
        turnId: 'turn-old',
        ok: true,
        displayText: '旧轮次第一句。旧轮次尚未轮到合成的第二句。',
        message: { role: 'assistant', content: '旧轮次第一句。旧轮次尚未轮到合成的第二句。', clientId: 'a:old' },
      })

      expect(state.speakCalls).toHaveLength(1)

      // 用户在主窗口立刻发出新消息，主进程广播新一轮 turn_start
      state.sessionHandler!({
        type: 'turn_start',
        roleId: 'kaltsit',
        turnId: 'turn-new',
        turnStartedAt: 2000,
      })
      state.speakCalls[0]!.resolve({
        success: true,
        data: { audio: new Uint8Array(), mimeType: '', skipped: true },
      })
      await flushAsync()

      // old-2 已被清空，不应再请求合成
      expect(state.speakCalls).toHaveLength(1)
      expect(state.savedVoices).toHaveLength(0)

      state.sessionHandler!({
        type: 'segment',
        roleId: 'kaltsit',
        turnId: 'turn-new',
        segmentId: 'new-1',
        name: '凯尔希',
        language: 'ja',
        text: '今は見えていない。',
        turnStartedAt: 2000,
        assistantClientId: 'a:new',
      })
      state.sessionHandler!({
        type: 'turn_done',
        roleId: 'kaltsit',
        turnId: 'turn-new',
        ok: true,
        displayText: '今は見えていない。',
        message: { role: 'assistant', content: '今は見えていない。', clientId: 'a:new' },
      })

      expect(state.speakCalls).toHaveLength(2)
      state.speakCalls[1]!.resolve({
        success: true,
        data: { audio: makeTestWav(8_000), mimeType: 'audio/wav' },
      })
      await flushAsync()

      expect(state.savedVoices).toHaveLength(1)
      expect(state.savedVoices[0]?.clientId).toBe('a:new')
    } finally {
      handle.dispose()
    }
  })
})
