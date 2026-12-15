import type { RoleCardEntry, RoleVoiceEmotionSample, TTSConfig } from '@shared/types'
import { readRoleVoiceConfig } from '../role/cardLoader'
import type { TTSAdapter, TTSGenerateRequest, TTSGenerateResponse } from './types'
import { pickString } from './configValue'
import { getErrorMessage } from '@shared/app/errors'

function pickEmotionSample(
  card: RoleCardEntry | null | undefined,
  cardVoice: Record<string, unknown> | null,
  emotion: string | undefined,
): RoleVoiceEmotionSample | null {
  if (!emotion) return null
  const needle = emotion.trim().toLowerCase()
  if (!needle) return null
  const rawMap =
    card?.voice?.emotions ??
    (cardVoice?.emotions && typeof cardVoice.emotions === 'object' && !Array.isArray(cardVoice.emotions)
      ? (cardVoice.emotions as Record<string, RoleVoiceEmotionSample>)
      : undefined)
  if (!rawMap) return null
  for (const [k, sample] of Object.entries(rawMap)) {
    if (k.trim().toLowerCase() === needle && sample && typeof sample === 'object') {
      return sample
    }
  }
  return null
}

/**
 * 云端 BYOK OpenAI 兼容语音合成适配器（支持 OpenAI / Fish Audio / SiliconFlow / CosyVoice 等 /audio/speech 网关）
 * 默认请求 response_format: 'opus'，直接返回高压缩比 Ogg-Opus 音频字节。
 */
export class CloudOpenAITTSAdapter implements TTSAdapter {
  readonly provider = 'openai-tts'

  reset(): void {}

  private resolveCloudSettings(
    cfg: TTSConfig,
    card?: RoleCardEntry | null,
    emotion?: string,
  ): { baseURL: string; apiKey: string; model: string; voice: string; speed: number; instructions?: string } {
    const cardVoice = card ? readRoleVoiceConfig(card) : null
    const sample = pickEmotionSample(card, cardVoice, emotion)
    const baseURL = (cfg.baseURL || 'https://api.openai.com/v1').trim().replace(/\/+$/, '')
    const apiKey = (cfg.cloudApiKey ?? '').trim()
    if (!baseURL) throw new Error('云端 TTS Base URL 未配置')
    if (!apiKey) throw new Error('云端 TTS API Key 未配置')
    const model = (cfg.cloudModel || 'tts-1').trim()
    const voice = (
      sample?.cloudVoice ||
      pickString(cardVoice ?? {}, 'cloudVoice') ||
      cfg.cloudVoice ||
      cfg.characterName ||
      'alloy'
    ).trim()
    const instructions = sample?.cloudStyle?.trim() || undefined
    return {
      baseURL,
      apiKey,
      model,
      voice,
      speed: Number.isFinite(cfg.speedFactor) && cfg.speedFactor > 0 ? cfg.speedFactor : 1,
      ...(instructions ? { instructions } : {}),
    }
  }

  checkAvailability(req: { globalConfig: TTSConfig; card?: RoleCardEntry | null }): { ok: boolean; reason?: string } {
    try {
      this.resolveCloudSettings(req.globalConfig, req.card)
      return { ok: true }
    } catch (err) {
      return { ok: false, reason: getErrorMessage(err) }
    }
  }

  async ping(req: { globalConfig: TTSConfig; card?: RoleCardEntry | null }): Promise<{ ok: boolean; message?: string }> {
    const check = this.checkAvailability(req)
    if (!check.ok) return { ok: false, message: check.reason }
    return { ok: true, message: 'Cloud OpenAI-compatible TTS configured' }
  }

  async generateSpeech(req: TTSGenerateRequest): Promise<TTSGenerateResponse> {
    const text = req.text.trim()
    if (!text) throw new Error('Empty TTS input')
    const settings = this.resolveCloudSettings(req.globalConfig, req.card, req.emotion)
    const url = settings.baseURL.endsWith('/audio/speech')
      ? settings.baseURL
      : `${settings.baseURL}/audio/speech`

    const body: Record<string, unknown> = {
      model: settings.model,
      input: text,
      voice: settings.voice,
      response_format: 'opus',
      speed: settings.speed,
      ...(settings.instructions ? { instructions: settings.instructions } : {}),
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: req.signal ? AbortSignal.any([req.signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
    })
    if (!res.ok) {
      const errText = await res.text()
      throw new Error(`Cloud TTS HTTP ${res.status}: ${errText.slice(0, 300)}`)
    }
    const contentType = res.headers.get('content-type') || 'audio/ogg'
    const buf = new Uint8Array(await res.arrayBuffer())
    return {
      audio: buf,
      mimeType: contentType.includes('wav') ? 'audio/wav' : 'audio/ogg',
    }
  }
}
