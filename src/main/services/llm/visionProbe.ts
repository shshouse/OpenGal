import { deflateSync } from 'node:zlib'
import { nativeImage } from 'electron'
import type { LLMConfig } from '@shared/types'
import { getErrorMessage } from '@shared/app/errors'
import { readConfig, writeConfig } from '../config/store'
import { logBus } from '../infra/logBus'
import { splitChunk } from './chunkSplit'

export type VisionProbeResult = 'yes' | 'no' | 'unknown'

export type VisionProbeOutcome =
  | { ok: true; reply: string }
  | { ok: false; status?: number; message?: string; isNetworkOrTimeout?: boolean }

const PROBE_TIMEOUT_MS = 20_000
const VISION_ERROR_RE = /image|vision|multimodal|图片|图像/i

let cachedRedPngDataUrl: string | null = null

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i]!
    for (let j = 0; j < 8; j++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const body = Buffer.concat([typeBuf, data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}

function buildSolidRedPngBuffer(size = 32): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const stride = 1 + size * 3
  const raw = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    const rowStart = y * stride
    raw[rowStart] = 0
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 3
      raw[px] = 255
      raw[px + 1] = 0
      raw[px + 2] = 0
    }
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function redPngDataUrl(): string {
  if (cachedRedPngDataUrl) return cachedRedPngDataUrl
  const png = buildSolidRedPngBuffer(32)
  // 用 PNG RGB 构造再经 nativeImage 规范化，避免 createFromBitmap 在不同平台下 BGRA/RGBA 通道反转
  try {
    if (nativeImage && typeof nativeImage.createFromBuffer === 'function') {
      const img = nativeImage.createFromBuffer(png)
      if (!img.isEmpty()) {
        cachedRedPngDataUrl = img.toDataURL()
        return cachedRedPngDataUrl
      }
    }
  } catch {
    // 非 Electron 测试环境直接退回原始 PNG data URL
  }
  cachedRedPngDataUrl = `data:image/png;base64,${png.toString('base64')}`
  return cachedRedPngDataUrl
}

export function visionCheckKey(cfg: Pick<LLMConfig, 'baseURL' | 'modelName'>): string {
  return `${cfg.baseURL.trim()}|${cfg.modelName.trim()}`
}

export function shouldAutoProbeVision(cfg: LLMConfig): boolean {
  const baseURL = cfg.baseURL?.trim()
  const apiKey = cfg.apiKey?.trim()
  const modelName = cfg.modelName?.trim()
  if (!baseURL || !apiKey || !modelName) return false
  if (cfg.multimodalSource === 'manual') return false
  return cfg.visionCheckedFor !== visionCheckKey(cfg)
}

export function classifyProbeResult(outcome: VisionProbeOutcome): VisionProbeResult {
  if (outcome.ok) {
    const text = outcome.reply.trim()
    if (!text) return 'unknown'
    if (text.includes('红') || /red/i.test(text)) return 'yes'
    return 'no'
  }
  if (outcome.isNetworkOrTimeout) return 'unknown'
  const status = outcome.status
  if (
    status === 401 ||
    status === 403 ||
    status === 429 ||
    (typeof status === 'number' && status >= 500)
  ) {
    return 'unknown'
  }
  if (status === 400 || status === 415 || status === 422) {
    return 'no'
  }
  if (VISION_ERROR_RE.test(outcome.message ?? '')) {
    return 'no'
  }
  return 'unknown'
}

export async function probeVision(cfg: LLMConfig): Promise<VisionProbeResult> {
  const baseURL = cfg.baseURL?.trim()
  const apiKey = cfg.apiKey?.trim()
  const modelName = cfg.modelName?.trim()
  if (!baseURL || !apiKey || !modelName) return 'unknown'

  const url = `${baseURL.replace(/\/+$/, '')}/chat/completions`
  // 不走 OpenAIAdapter.chat：后者在非流式无工具请求中会强制加 response_format: json_object，
  // 部分兼容服务在提示词未提 json 时直接返回 400，会把支持识图的模型误判为不支持。
  const baseBody: Record<string, unknown> = {
    model: modelName,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: '图片是什么颜色？只回答一个词' },
          { type: 'image_url', image_url: { url: redPngDataUrl() } },
        ],
      },
    ],
    max_tokens: 64,
    temperature: 0,
  }
  const withThinking =
    /deepseek/i.test(modelName) || /(?:^|\/\/)(?:[^/]*\.)?deepseek\.com/i.test(baseURL)

  const sendOnce = async (includeThinking: boolean): Promise<Response> => {
    const body = includeThinking
      ? { ...baseBody, thinking: { type: 'disabled' } }
      : baseBody
    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
  }

  try {
    let res = await sendOnce(withThinking)
    if (!res.ok && withThinking && (res.status === 400 || res.status === 422)) {
      res = await sendOnce(false)
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      const result = classifyProbeResult({
        ok: false,
        status: res.status,
        message: errText.slice(0, 500),
      })
      logBus.info('llm', `识图检测 (${modelName}) HTTP ${res.status} -> ${result}`)
      return result
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>
    }
    const rawContent = data.choices?.[0]?.message?.content ?? ''
    const { content } = splitChunk(rawContent, { insideThinkBlock: false })
    const result = classifyProbeResult({ ok: true, reply: content })
    logBus.info('llm', `识图检测 (${modelName}) 回复="${content.trim().slice(0, 40)}" -> ${result}`)
    return result
  } catch (err) {
    logBus.warn('llm', `识图检测未完成 (${modelName}): ${getErrorMessage(err)}`)
    return classifyProbeResult({
      ok: false,
      isNetworkOrTimeout: true,
      message: getErrorMessage(err),
    })
  }
}

export async function runAndApplyVisionProbe(
  target?: LLMConfig,
  opts?: { force?: boolean },
): Promise<VisionProbeResult> {
  const cfg = target ?? readConfig().llm
  if (!opts?.force && cfg.multimodalSource === 'manual') {
    return cfg.multimodal ? 'yes' : 'no'
  }
  const key = visionCheckKey(cfg)
  const result = await probeVision(cfg)
  if (result === 'unknown') return result

  const latest = readConfig()
  if (visionCheckKey(latest.llm) !== key) return result
  if (!opts?.force && latest.llm.multimodalSource === 'manual') {
    return latest.llm.multimodal ? 'yes' : 'no'
  }

  const multimodal = result === 'yes'
  const nextLlm: LLMConfig = {
    ...latest.llm,
    multimodal,
    multimodalSource: 'auto',
    visionCheckedFor: key,
  }
  const nextPresets = latest.llmPresets?.map((p) =>
    visionCheckKey(p) === key &&
    (p.apiKey || '') === (latest.llm.apiKey || '') &&
    (opts?.force || p.multimodalSource !== 'manual')
      ? { ...p, multimodal, multimodalSource: 'auto' as const, visionCheckedFor: key }
      : p,
  )
  writeConfig({
    llm: nextLlm,
    ...(nextPresets ? { llmPresets: nextPresets } : {}),
  })
  return result
}
