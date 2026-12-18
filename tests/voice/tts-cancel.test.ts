import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  signal: null as AbortSignal | null,
  adapter: null as null | {
    checkAvailability: () => { ok: boolean }
    generateSpeech: (args: { signal: AbortSignal }) => Promise<{ audio: Uint8Array<ArrayBuffer>; mimeType: string }>
  },
}))

vi.mock('../../src/main/services/config/store', () => ({
  readConfig: () => ({ tts: { enabled: true, provider: 'genie' }, activeRoleId: null }),
}))
vi.mock('../../src/main/services/role/cardLoader', () => ({ getRoleCard: () => null }))
vi.mock('../../src/main/services/tts/server', () => ({ startGptSovitsServer: async () => {} }))
vi.mock('../../src/main/services/infra/logBus', () => ({
  logBus: { info: () => {}, warn: () => {}, error: () => {} },
}))
vi.mock('../../src/main/services/tts/factory', () => ({
  chooseTTSAdapter: () => state.adapter,
  resetAllTTSAdapters: () => {},
}))

import { cancelSpeech, resetTTSState, speak, warmupTTS } from '../../src/main/services/tts/client'

describe('ttsClient cancellation', () => {
  it('取消会传到 adapter，且下一次合成仍可用', async () => {
    state.adapter = {
      checkAvailability: () => ({ ok: true }),
      generateSpeech: ({ signal }) => {
        state.signal = signal
        return new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true }),
        )
      },
    }
    const request = speak({ text: 'old speech' })
    cancelSpeech()
    expect(state.signal?.aborted).toBe(true)
    expect((await request).skipped).toBe(true)

    state.adapter.generateSpeech = async () => ({ audio: new TextEncoder().encode('new'), mimeType: 'audio/wav' })
    expect(Buffer.from((await speak({ text: 'new speech' })).audio).toString()).toBe('new')
  })

  it('取消也能中止 warmup', async () => {
    resetTTSState()
    state.adapter = {
      checkAvailability: () => ({ ok: true }),
      generateSpeech: ({ signal }) => {
        state.signal = signal
        return new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true }),
        )
      },
    }
    const warmup = warmupTTS()
    cancelSpeech()
    expect(state.signal?.aborted).toBe(true)
    expect(await warmup).toBe(false)
  })

  it('同一角色的并发与重复 warmup 自动去重，不再触发多重合成竞态', async () => {
    resetTTSState()
    let calls = 0
    state.adapter = {
      checkAvailability: () => ({ ok: true }),
      generateSpeech: async () => {
        calls += 1
        await new Promise((r) => setTimeout(r, 15))
        return { audio: new TextEncoder().encode('ok'), mimeType: 'audio/wav' }
      },
    }
    const [r1, r2] = await Promise.all([warmupTTS(), warmupTTS()])
    expect(r1).toBe(true)
    expect(r2).toBe(true)
    expect(calls).toBe(1)

    expect(await warmupTTS()).toBe(true)
    expect(calls).toBe(1)
  })
})
