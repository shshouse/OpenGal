import fs from 'node:fs'
import { roleSpeechLanguage } from '@shared/dialogue/subtitles'
import type { RoleCardEntry, TTSConfig } from '@shared/types'
import { resolveVoicePath } from '../infra/paths'
import { readRoleVoiceConfig, resolveRoleVoiceFile } from '../role/cardLoader'
import { applyTtsPortShift, assertLocalBaseURL } from './port'
import type {
  TTSAdapter,
  TTSGenerateRequest,
  TTSGenerateResponse,
} from './types'
import { pickString } from './configValue'
import { fetchReadable, normalizeBaseURL, type TtsEndpoint } from './http'
import { getErrorMessage } from '@shared/app/errors'

interface ResolvedTTSSettings {
  baseURL: string
  gptModelAbs: string
  sovitsModelAbs: string
  refAudioAbs: string
  referenceText: string
  referenceLanguage: string
  outputLanguage: string
  speedFactor: number
  textSplitMethod: string
}

export class GptSovitsAdapter implements TTSAdapter {
  readonly provider = 'gpt-sovits'
  private appliedWeights = new Map<string, { gpt?: string; sovits?: string }>()

  reset(): void {
    this.appliedWeights.clear()
  }

  private endpoint(baseURL: string): TtsEndpoint {
    return {
      service: 'GPT-SoVITS',
      baseURL,
      startHint: '请到「设置 → TTS → 启动服务」启动后端，或确认 baseURL 端口与服务一致。',
    }
  }

  async ping(req: { globalConfig: TTSConfig; card?: RoleCardEntry | null }): Promise<{ ok: boolean; message?: string }> {
    const cfg = req.globalConfig
    if (!cfg.enabled) return { ok: false, message: 'TTS 未启用' }
    const cardVoice = req.card ? readRoleVoiceConfig(req.card) : null
    const base = applyTtsPortShift(
      normalizeBaseURL(pickString(cardVoice ?? {}, 'baseURL') || cfg.baseURL),
    )
    if (!base) return { ok: false, message: 'TTS baseURL is not configured' }
    assertLocalBaseURL(base)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3_000)
    try {
      const res = await fetchReadable(
        `${base}/control?command=ping`,
        { signal: controller.signal },
        this.endpoint(base),
      )
      return { ok: true, message: `GPT-SoVITS API OK (HTTP ${res.status})` }
    } catch (err) {
      return { ok: false, message: getErrorMessage(err) }
    } finally {
      clearTimeout(timer)
    }
  }

  checkAvailability(req: { globalConfig: TTSConfig; card?: RoleCardEntry | null }): { ok: boolean; reason?: string } {
    try {
      this.resolveSettings({ text: '', globalConfig: req.globalConfig, card: req.card ?? null })
      return { ok: true }
    } catch (err) {
      return { ok: false, reason: getErrorMessage(err) }
    }
  }

  async generateSpeech(req: TTSGenerateRequest): Promise<TTSGenerateResponse> {
    const text = req.text.trim()
    if (!text) throw new Error('Empty TTS input')

    const settings = this.resolveSettings(req)
    await this.applyWeightsIfNeeded(settings)
    req.signal?.throwIfAborted()

    const body = {
      text,
      text_lang: settings.outputLanguage || 'auto',
      ref_audio_path: settings.refAudioAbs,
      prompt_text: settings.referenceText,
      prompt_lang: settings.referenceLanguage || 'zh',
      top_k: 5,
      top_p: 1,
      temperature: 1,
      text_split_method: settings.textSplitMethod || 'cut5',
      batch_size: 1,
      speed_factor: settings.speedFactor ?? 1,
      streaming_mode: false,
      media_type: 'wav',
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 120_000)
    try {
      const res = await fetchReadable(
        `${settings.baseURL}/tts`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: req.signal ? AbortSignal.any([controller.signal, req.signal]) : controller.signal,
        },
        this.endpoint(settings.baseURL),
      )
      if (!res.ok) {
        const errText = await res.text()
        throw new Error(`TTS error ${res.status}: ${errText.slice(0, 500)}`)
      }
      const buffer = Buffer.from(await res.arrayBuffer())
      return {
        audio: new Uint8Array(buffer),
        mimeType: 'audio/wav',
      }
    } finally {
      clearTimeout(timer)
    }
  }
  private resolveSettings(req: TTSGenerateRequest): ResolvedTTSSettings {
    const cfg = req.globalConfig
    if (!cfg.enabled) throw new Error('TTS is disabled')

    const card = req.card
    const cardVoice = card ? readRoleVoiceConfig(card) : null
    const merged: Record<string, unknown> = {
      baseURL: cfg.baseURL,
      gptModel: cfg.gptModelRelPath,
      sovitsModel: cfg.sovitsModelRelPath,
      referenceAudio: cfg.referenceAudioRelPath,
      referenceText: cfg.referenceText,
      referenceLanguage: cfg.referenceLanguage,
      outputLanguage: cfg.outputLanguage,
      speedFactor: cfg.speedFactor,
      textSplitMethod: cfg.textSplitMethod,
    }
    if (cardVoice) {
      for (const key of [
        'baseURL',
        'gptModel',
        'sovitsModel',
        'referenceAudio',
        'referenceText',
        'referenceLanguage',
        'outputLanguage',
        'speedFactor',
        'textSplitMethod',
      ]) {
        if (cardVoice[key] !== undefined && cardVoice[key] !== null && cardVoice[key] !== '') {
          merged[key] = cardVoice[key]
        }
      }
      if (!cardVoice.referenceText) merged.referenceText = ''
    }
    if (req.emotion) {
      const needle = req.emotion.trim().toLowerCase()
      const emotionsMap =
        card?.voice?.emotions ??
        (cardVoice?.emotions && typeof cardVoice.emotions === 'object' && !Array.isArray(cardVoice.emotions)
          ? (cardVoice.emotions as Record<string, { referenceAudio?: string; referenceText?: string; referenceLanguage?: string }>)
          : undefined)
      if (needle && emotionsMap) {
        for (const [emoKey, sample] of Object.entries(emotionsMap)) {
          if (emoKey.trim().toLowerCase() === needle && sample && typeof sample === 'object') {
            if (sample.referenceAudio) merged.referenceAudio = sample.referenceAudio
            if (sample.referenceText !== undefined) merged.referenceText = sample.referenceText
            if (sample.referenceLanguage) merged.referenceLanguage = sample.referenceLanguage
            break
          }
        }
      }
    }
    if (req.overrides) {
      if (req.overrides.baseURL) merged.baseURL = req.overrides.baseURL
      if (req.overrides.gptModelRelPath) merged.gptModel = req.overrides.gptModelRelPath
      if (req.overrides.sovitsModelRelPath) merged.sovitsModel = req.overrides.sovitsModelRelPath
      if (req.overrides.referenceAudioRelPath) {
        merged.referenceAudio = req.overrides.referenceAudioRelPath
      }
      if (req.overrides.referenceText) merged.referenceText = req.overrides.referenceText
      if (req.overrides.referenceLanguage) merged.referenceLanguage = req.overrides.referenceLanguage
      if (req.overrides.outputLanguage) merged.outputLanguage = req.overrides.outputLanguage
      if (req.overrides.speedFactor !== undefined) merged.speedFactor = req.overrides.speedFactor
      if (req.overrides.textSplitMethod) merged.textSplitMethod = req.overrides.textSplitMethod
    }

    const baseURL = applyTtsPortShift(normalizeBaseURL(pickString(merged, 'baseURL')))
    if (!baseURL) throw new Error('TTS baseURL is not configured')
    assertLocalBaseURL(baseURL)

    const gptRel = pickString(merged, 'gptModel')
    const sovitsRel = pickString(merged, 'sovitsModel')
    const refRel = pickString(merged, 'referenceAudio')
    if (!gptRel) throw new Error('GPT model path is not configured')
    if (!sovitsRel) throw new Error('SoVITS model path is not configured')
    if (!refRel) throw new Error('Reference audio is not configured')

    const gptAbs = card ? resolveRoleVoiceFile(card, gptRel) : resolveVoicePath(gptRel)
    const sovitsAbs = card ? resolveRoleVoiceFile(card, sovitsRel) : resolveVoicePath(sovitsRel)
    const refAbs = card ? resolveRoleVoiceFile(card, refRel) : resolveVoicePath(refRel)

    if (!fs.existsSync(gptAbs)) throw new Error(`GPT weights not found: ${gptAbs}`)
    if (!fs.existsSync(sovitsAbs)) throw new Error(`SoVITS weights not found: ${sovitsAbs}`)
    if (!fs.existsSync(refAbs)) throw new Error(`Reference audio not found: ${refAbs}`)

    const referenceText = pickString(merged, 'referenceText')

    return {
      baseURL,
      gptModelAbs: gptAbs,
      sovitsModelAbs: sovitsAbs,
      refAudioAbs: refAbs,
      referenceText,
      referenceLanguage: pickString(merged, 'referenceLanguage') || 'zh',
      outputLanguage: card?.language
        ? roleSpeechLanguage(card.language)
        : pickString(merged, 'outputLanguage') || 'auto',
      speedFactor: typeof merged.speedFactor === 'number' ? (merged.speedFactor as number) : 1,
      textSplitMethod: pickString(merged, 'textSplitMethod') || 'cut5',
    }
  }

  private async applyWeightsIfNeeded(settings: ResolvedTTSSettings): Promise<void> {
    const current = this.appliedWeights.get(settings.baseURL) ?? {}
    if (current.gpt !== settings.gptModelAbs) {
      const url = `${settings.baseURL}/set_gpt_weights?weights_path=${encodeURIComponent(settings.gptModelAbs)}`
      const res = await fetchReadable(url, { method: 'GET' }, this.endpoint(settings.baseURL))
      if (!res.ok) {
        throw new Error(`set_gpt_weights failed (${res.status}): ${await res.text()}`)
      }
      current.gpt = settings.gptModelAbs
    }
    if (current.sovits !== settings.sovitsModelAbs) {
      const url = `${settings.baseURL}/set_sovits_weights?weights_path=${encodeURIComponent(settings.sovitsModelAbs)}`
      const res = await fetchReadable(url, { method: 'GET' }, this.endpoint(settings.baseURL))
      if (!res.ok) {
        throw new Error(`set_sovits_weights failed (${res.status}): ${await res.text()}`)
      }
      current.sovits = settings.sovitsModelAbs
    }
    this.appliedWeights.set(settings.baseURL, current)
  }
}

