import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  concatFloat32Arrays,
  decodeWavToMonoFloat32,
  encodeMonoFloat32AsWav,
  muxOpusPacketsToOgg,
  oggCrc32,
  resampleMonoTo48k,
} from '../../src/shared/audio/oggOpusMuxer'
import { GenieAdapter } from '../../src/main/services/tts/genieAdapter'
import type { RoleCardEntry, TTSConfig } from '../../src/shared/types'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-emotion-tts-'))

describe('RFC 7845 Ogg-Opus 容器封装与多情绪参考音按需切换', () => {
  beforeAll(() => {
    fs.mkdirSync(path.join(tmpDir, 'tts_models'), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, 'default.wav'), encodeMonoFloat32AsWav(new Float32Array(32_000), 32_000))
    fs.writeFileSync(path.join(tmpDir, 'happy.wav'), encodeMonoFloat32AsWav(new Float32Array(32_000), 32_000))
    fs.writeFileSync(path.join(tmpDir, 'sad.wav'), encodeMonoFloat32AsWav(new Float32Array(32_000), 32_000))
  })

  afterAll(() => {
    vi.unstubAllGlobals()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('解码 32kHz WAV、重采样拼接并封装符合 RFC 7845 标准的 Ogg-Opus 文件', () => {
    const sine = new Float32Array(16_000)
    for (let i = 0; i < sine.length; i++) {
      sine[i] = Math.sin((2 * Math.PI * 440 * i) / 32_000) * 0.5
    }
    const wav = encodeMonoFloat32AsWav(sine, 32_000)
    const decoded = decodeWavToMonoFloat32(wav)
    expect(decoded).not.toBeNull()
    expect(decoded!.sampleRate).toBe(32_000)
    expect(decoded!.durationMs).toBe(500)

    const resampled = resampleMonoTo48k(decoded!.samples, decoded!.sampleRate)
    expect(resampled.length).toBe(24_000)
    const merged = concatFloat32Arrays([resampled, resampled], 2400)
    expect(merged.length).toBe(50_400)

    const ogg = muxOpusPacketsToOgg([
      { data: new Uint8Array([0xf8, 0xff, 0xfe]), samples48k: 960 },
      { data: new Uint8Array([0xf8, 0x11, 0x22]), samples48k: 960 },
    ])

    // 验证首包 OggS 魔数、OpusHead 头与 Ogg 页面 CRC 完整性
    expect(String.fromCharCode(ogg[0]!, ogg[1]!, ogg[2]!, ogg[3]!)).toBe('OggS')
    expect(ogg[5]).toBe(0x02) // BOS
    const page0Segs = ogg[26]!
    const page0Len = 27 + page0Segs + ogg[27]!
    const page0Copy = ogg.slice(0, page0Len)
    const storedCrc = new DataView(page0Copy.buffer).getUint32(22, true)
    new DataView(page0Copy.buffer).setUint32(22, 0, true)
    expect(oggCrc32(page0Copy)).toBe(storedCrc)
    const headMagic = new TextDecoder().decode(ogg.subarray(28, 36))
    expect(headMagic).toBe('OpusHead')
  })

  it('Genie 适配器仅加载一次 ONNX 模型，随 <e:情绪> 变化按需切换参考音频且相同情绪不重复设置', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    const fakeSpeechWav = encodeMonoFloat32AsWav(new Float32Array(32_000), 32_000)

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input)
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
        calls.push({ url, body })
        if (url.endsWith('/tts')) {
          return new Response(fakeSpeechWav, { status: 200 })
        }
        return new Response('{}', { status: 200 })
      }),
    )

    const adapter = new GenieAdapter()
    const globalConfig: TTSConfig = {
      enabled: true,
      provider: 'genie',
      baseURL: 'http://127.0.0.1:39880',
      gptModelRelPath: '',
      sovitsModelRelPath: '',
      characterName: 'test_role',
      onnxModelDir: '',
      referenceAudioRelPath: '',
      referenceText: '',
      referenceLanguage: 'zh',
      outputLanguage: 'zh',
      speedFactor: 1,
      textSplitMethod: 'cut5',
    }
    const card: RoleCardEntry = {
      id: 'r1',
      name: '测试角色',
      language: 'zh',
      windowMode: 'mate',
      rootPath: tmpDir,
      folderName: 'r1',
      performance: { mode: 'none' },
      persona: { description: '测试', personality: '测试' },
      voice: {
        engine: 'genie',
        characterName: 'test_role',
        onnxModelDir: 'tts_models',
        referenceAudio: 'default.wav',
        referenceText: '默认语气参考文本',
        referenceLanguage: 'zh',
        outputLanguage: 'zh',
        emotions: {
          happy: { referenceAudio: 'happy.wav', referenceText: '开心语气参考文本' },
          sad: { referenceAudio: 'sad.wav', referenceText: '低落语气参考文本' },
        },
      },
    }

    // 第 1 句：happy -> 触发 1 次 /load_role + 1 次 /set_reference_audio (happy.wav) + /tts
    await adapter.generateSpeech({ text: '今天真开心呀', emotion: 'happy', globalConfig, card })
    // 第 2 句：仍为 happy -> 0 次 /load_role + 0 次 /set_reference_audio + /tts
    await adapter.generateSpeech({ text: '太棒啦', emotion: 'happy', globalConfig, card })
    // 第 3 句：切换为 sad -> 0 次 /load_role + 1 次 /set_reference_audio (sad.wav) + /tts
    await adapter.generateSpeech({ text: '稍微有点遗憾呢', emotion: 'sad', globalConfig, card })
    // 第 4 句：未知情绪 unknown -> 自动回退 default.wav
    await adapter.generateSpeech({ text: '恢复平常心吧', emotion: 'unknown', globalConfig, card })

    const loadCalls = calls.filter((c) => c.url.endsWith('/load_role'))
    const refCalls = calls.filter((c) => c.url.endsWith('/set_reference_audio'))
    const ttsCalls = calls.filter((c) => c.url.endsWith('/tts'))

    expect(loadCalls).toHaveLength(1)
    expect(ttsCalls).toHaveLength(4)
    expect(refCalls).toHaveLength(3)
    expect(String(refCalls[0]?.body.audio_path)).toContain('happy.wav')
    expect(String(refCalls[1]?.body.audio_path)).toContain('sad.wav')
    expect(String(refCalls[2]?.body.audio_path)).toContain('default.wav')
  })
})
