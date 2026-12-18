import type { TTSConfig } from '@shared/types'
import { readConfig } from '../config/store'
import { getRoleCard } from '../role/cardLoader'
import { chooseTTSAdapter, resetAllTTSAdapters } from './factory'
import { startGptSovitsServer } from './server'
import { logBus } from '../infra/logBus'
import { getErrorMessage, getErrorStack } from '@shared/app/errors'

export interface TTSSpeakRequest {
  text: string
  emotion?: string
  roleCardId?: string
  overrides?: Partial<TTSConfig>
}

export interface TTSSpeakResponse {
  /** WAV 原始字节，经 IPC 以 structured clone 传递；不再转 base64。 */
  audio: Uint8Array<ArrayBuffer>
  mimeType: string
  skipped?: boolean
}

function resolveActiveCard(explicitId: string | undefined) {
  const cfg = readConfig()
  const id = explicitId || cfg.activeRoleId
  if (!id) return null
  return getRoleCard(id)
}

export async function pingTTS(): Promise<{ ok: boolean; message?: string }> {
  const config = readConfig().tts
  const card = resolveActiveCard(undefined)
  const provider = config.provider
  const adapter = chooseTTSAdapter(provider)
  const res = await adapter.ping({ globalConfig: config, card })
  if (res.ok) {
    logBus.info('tts', `ping 成功 provider=${provider}`)
  } else {
    logBus.warn('tts', `ping 失败: ${res.message ?? ''}`)
  }
  return res
}

export function resetTTSState(): void {
  resetAllTTSAdapters()
  warmedKeys.clear()
  logBus.info('tts', '已重置所有 TTS 适配器状态')
}

const WARMUP_TEXT: Record<string, string> = { zh: '你好', ja: 'こんにちは', en: 'Hello', ko: '안녕하세요' }
const warmedKeys = new Set<string>()
interface ActiveWarmup {
  key: string
  controller: AbortController
  promise: Promise<boolean>
}
let activeWarmup: ActiveWarmup | null = null

function clearActiveWarmupIfMatch(controller: AbortController): void {
  if (activeWarmup?.controller === controller) {
    activeWarmup = null
  }
}

// Genie 冷启动首句要背上模型加载(~7s)+首次推理(~3s)，服务就绪/切角色时用短句烧掉；
// 并发触发或已预热过同一角色时自动去重，避免切角色瞬间把多个 /load_role 与 /tts 撞成竞态。
export async function warmupTTS(): Promise<boolean> {
  const config = readConfig().tts
  if (!config.enabled) return false
  const card = resolveActiveCard(undefined)
  const provider = config.provider
  if (provider !== 'genie') return false
  const key = `${provider}::${card?.id ?? '_global'}::${config.baseURL}`
  if (warmedKeys.has(key)) return true
  if (activeWarmup) {
    if (activeWarmup.key === key) return activeWarmup.promise
    activeWarmup.controller.abort()
    activeWarmup = null
  }
  const adapter = chooseTTSAdapter(provider)
  const lang = card?.language?.split('-')[0] ?? config.referenceLanguage ?? 'zh'
  const controller = new AbortController()
  speechRequests.add(controller)
  const promise = (async (): Promise<boolean> => {
    try {
      await adapter.generateSpeech({
        text: WARMUP_TEXT[lang] ?? '你好',
        globalConfig: config,
        card,
        signal: controller.signal,
      })
      warmedKeys.add(key)
      logBus.info('tts', `Genie 预热完成，首句延迟已消除 provider=${provider}`)
      return true
    } catch (err) {
      if (controller.signal.aborted) {
        logBus.info('tts', 'Genie 预热已取消')
        return false
      }
      logBus.warn('tts', `Genie 预热失败（不影响后续使用）: ${getErrorMessage(err)}`)
      return false
    } finally {
      speechRequests.delete(controller)
      clearActiveWarmupIfMatch(controller)
    }
  })()
  activeWarmup = { key, controller, promise }
  return promise
}

let autoStartBusy = false

// 引擎由全局设置决定；角色卡只声明模型格式，声明与引擎不匹配或模型缺失时不可用
export function checkTTSCompat(roleCardId?: string): { ok: boolean; reason?: string } {
  const config = readConfig().tts
  if (!config.enabled) return { ok: false, reason: 'TTS 未启用' }
  const card = resolveActiveCard(roleCardId)
  const provider = config.provider
  const engine = card?.voice?.engine
  // 用户显式选用云端 BYOK TTS 时允许为任意角色合成语音；本地引擎则校验模型格式一致
  if (provider !== 'openai-tts' && engine && engine !== provider) {
    return { ok: false, reason: `当前角色模型为 ${engine} 格式，与所选引擎 ${provider} 不匹配` }
  }
  return chooseTTSAdapter(provider).checkAvailability({ globalConfig: config, card })
}

const speechRequests = new Set<AbortController>()

export function cancelSpeech(): void {
  for (const controller of speechRequests) controller.abort()
}

export async function speak(request: TTSSpeakRequest): Promise<TTSSpeakResponse> {
  const controller = new AbortController()
  speechRequests.add(controller)
  try { return await speakRequest(request, controller.signal) } finally { speechRequests.delete(controller) }
}

async function speakRequest(request: TTSSpeakRequest, signal: AbortSignal): Promise<TTSSpeakResponse> {
  const config = readConfig().tts
  const card = resolveActiveCard(request.roleCardId)
  const provider = config.provider
  const compat = checkTTSCompat(request.roleCardId)
  if (!compat.ok) {
    logBus.warn('tts', `TTS 不可用，已跳过语音: ${compat.reason}`)
    return { audio: new Uint8Array(), mimeType: '', skipped: true }
  }
  const adapter = chooseTTSAdapter(provider)
  const preview = request.text.slice(0, 80) + (request.text.length > 80 ? '...' : '')
  logBus.info('tts', `合成开始 provider=${provider} 文本=${preview}`)
  try {
    const res = await adapter.generateSpeech({
      text: request.text,
      ...(request.emotion ? { emotion: request.emotion } : {}),
      globalConfig: config,
      card,
      overrides: request.overrides,
      signal,
    })
    logBus.info('tts', `合成完成 字节=${res.audio.byteLength} type=${res.mimeType}`)
    return res
  } catch (err) {
    if (signal.aborted) return { audio: new Uint8Array(), mimeType: '', skipped: true }
    const msg = getErrorMessage(err)
   const connRefused = /连接被拒绝|ECONNREFUSED/.test(msg)
    if (connRefused && provider === 'gpt-sovits' && !autoStartBusy) {
      autoStartBusy = true
      try {
        logBus.info('tts', '检测到 GPT-SoVITS 未启动，自动拉起服务（首次需 30-90 秒）...')
        await startGptSovitsServer()
        signal.throwIfAborted()
        const res = await adapter.generateSpeech({
          text: request.text,
          ...(request.emotion ? { emotion: request.emotion } : {}),
          globalConfig: config,
          card,
          overrides: request.overrides,
          signal,
        })
        logBus.info('tts', `自动拉起后合成成功 字节=${res.audio.byteLength}`)
        return res
      } catch (retryErr) {
        logBus.error('tts', `自动拉起后合成仍失败: ${getErrorMessage(retryErr)}`, getErrorStack(retryErr))
        throw retryErr
      } finally {
        autoStartBusy = false
      }
    }
    logBus.error('tts', `合成失败: ${msg}`, getErrorStack(err))
    throw err
  }
}
