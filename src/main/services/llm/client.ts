import type { ChatMessage, LLMConfig, LLMRequest, LLMResponse, LLMUsage, LlmStreamEvent } from '@shared/types'
import { IpcChannels } from '@shared/app/ipc-channels'
import { resolveSlotConfig } from '@shared/llm/slot'
import type { BrowserWindow } from 'electron'
import { readConfig } from '../config/store'
import { chooseAdapter } from './factory'
import { logBus } from '../infra/logBus'
import { getErrorMessage, getErrorStack, isAbortError } from '@shared/app/errors'

// 只发送协议字段：dbId/ts/contextTag 是本地辅助信息，不能进入 API 请求体
function toApiMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message) => {
    const out: ChatMessage = { role: message.role, content: message.content }
    if (message.tool_calls) out.tool_calls = message.tool_calls
    if (message.tool_call_id) out.tool_call_id = message.tool_call_id
    if (message.name) out.name = message.name
    return out
  })
}

function resolveSettings(request: LLMRequest): LLMConfig {
  const config = readConfig()
  const base = resolveSlotConfig(config.llm, config.llmPresets, config.llmSubPresetId, request.slot ?? 'main').config
  const overrides = { ...(request.overrides ?? {}) }
  delete overrides.baseURL
  delete overrides.apiKey
  delete overrides.provider
  const settings: LLMConfig = { ...base, ...overrides }
  if (!settings.apiKey) throw new Error('API key is not configured')
  if (!settings.baseURL) {
    throw new Error('Base URL is not configured')
  }
  if (!settings.modelName) throw new Error('Model name is not configured')
  return settings
}

// 副手槽位是否解析到了独立于主模型的 preset（回退主模型时无需二次重试）
function subLaneDistinct(request: LLMRequest): boolean {
  if (request.slot !== 'sub') return false
  const config = readConfig()
  return !resolveSlotConfig(config.llm, config.llmPresets, config.llmSubPresetId, 'sub').isFallback
}

function messageTextOf(m: LLMRequest['messages'][number]): string {
  return typeof m.content === 'string'
    ? m.content
    : m.content.map((p) => (p.type === 'text' ? p.text : '[图片]')).join(' ')
}

function describeRequest(request: LLMRequest): string {
  const counts = new Map<string, number>()
  let total = 0
  for (const m of request.messages) {
    counts.set(m.role, (counts.get(m.role) ?? 0) + 1)
    total += messageTextOf(m).length
  }
  const parts = Array.from(counts.entries())
    .map(([r, c]) => `${r}×${c}`)
    .join('/')
  let summary = `消息=${parts} 共${(total / 1000).toFixed(1)}k字`
  if (request.tools?.length) summary += ` tools=${request.tools.length}`
  const lastUser = [...request.messages].reverse().find((m) => m.role === 'user')
  if (lastUser) {
    const text = messageTextOf(lastUser).replace(/\s+/g, ' ')
    if (text) summary += ` 末条="${text.slice(0, 60)}${text.length > 60 ? '…' : ''}"`
  }
  return summary
}

// OpenAI 兼容 /models 端点
export async function listProviderModels(
  baseURL: string,
  apiKey: string,
): Promise<string[]> {
  const url = `${baseURL.replace(/\/+$/, '')}/models`
  const res = await fetch(url, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`)
  }
  const data = (await res.json()) as { data?: Array<{ id?: string }> }
  const list = Array.isArray(data?.data) ? data.data : []
  return list
    .map((m) => (typeof m?.id === 'string' ? m.id : ''))
    .filter((id) => id.length > 0)
    .sort()
}
export async function callLLM(request: LLMRequest): Promise<LLMResponse> {
  try {
    return await callLLMOnce(request)
  } catch (err) {
    if (subLaneDistinct(request)) {
      logBus.warn('llm', `副手模型调用失败，降级主模型重试: ${getErrorMessage(err)}`)
      return callLLMOnce({ ...request, slot: 'main' })
    }
    throw err
  }
}

async function callLLMOnce(request: LLMRequest): Promise<LLMResponse> {
  const settings = resolveSettings(request)
  const adapter = chooseAdapter(settings)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 120_000)
  logBus.info(
    'llm',
    `请求开始 (non-stream) slot=${request.slot ?? 'main'} provider=${settings.provider} model=${settings.modelName}`,
    describeRequest(request),
  )
  try {
    const res = await adapter.chat({
      messages: toApiMessages(request.messages),
      config: settings,
      signal: controller.signal,
      tools: request.tools,
      toolChoice: request.toolChoice,
    })
    const reasoning = res.reasoning ?? ''
    logBus.info(
      'llm',
      `请求完成 (non-stream) 回复=${res.content.length}字${res.toolCalls?.length ? ` tools=${res.toolCalls.length}` : ''}${reasoning ? ` reasoning=${reasoning.length}字` : ''}${cacheNote(res.usage)}`,
      res.content.slice(0, 300),
    )
    return res
  } catch (err) {
    logBus.error('llm', `请求失败 (non-stream): ${getErrorMessage(err)}`, getErrorStack(err))
    throw err
  } finally {
    clearTimeout(timer)
  }
}

const activeStreams = new Map<string, AbortController>()

export function abortStream(streamId: string): void {
  const controller = activeStreams.get(streamId)
  if (controller) {
    controller.abort()
    activeStreams.delete(streamId)
  }
}

function cacheNote(usage?: LLMUsage): string {
  if (!usage || typeof usage.cachedTokens !== 'number') return ''
  const ratio = usage.promptTokens > 0 ? Math.round((usage.cachedTokens / usage.promptTokens) * 100) : 0
  return ` prompt=${usage.promptTokens} cached=${usage.cachedTokens}(${ratio}%)`
}

export interface InternalStreamCallbacks {
  onContent: (delta: string) => void
  onReasoning?: (delta: string) => void
  onToolCalls?: (calls: import('@shared/types').ToolCall[]) => void
  onUsage?: (usage: LLMUsage) => void
}

export async function streamLLM(
  request: LLMRequest,
  callbacks: InternalStreamCallbacks,
  externalSignal?: AbortSignal,
): Promise<void> {
  const settings = resolveSettings(request)
  const adapter = chooseAdapter(settings)
  const controller = new AbortController()
  const onExternalAbort = (): void => controller.abort()
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true })

  const STREAM_IDLE_MS = 90_000
  const STREAM_HARD_CAP_MS = 600_000
  const startedAt = Date.now()
  let lastUsage: LLMUsage | undefined
  let toolCallCount = 0
  let contentChars = 0
  let reasoningChars = 0
  const contentBuf: string[] = []
  let idleTimer: ReturnType<typeof setTimeout> | null = null

  const hardTimer = setTimeout(() => {
    logBus.warn('llm', '流总时长超过硬上限，强制中断')
    controller.abort()
  }, STREAM_HARD_CAP_MS)
  const armIdle = (): void => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      logBus.warn('llm', `流空闲超过 ${STREAM_IDLE_MS / 1000}s，判定挂起并中断`)
      controller.abort()
    }, STREAM_IDLE_MS)
  }
  armIdle()

  logBus.info(
    'llm',
    `请求开始 (session-stream) provider=${settings.provider} model=${settings.modelName}`,
    describeRequest(request),
  )

  try {
    await adapter.chatStream(
      {
        messages: toApiMessages(request.messages),
        config: settings,
        signal: controller.signal,
        tools: request.tools,
        toolChoice: request.toolChoice,
      },
      {
        onContent: (delta) => {
          armIdle()
          contentChars += delta.length
          contentBuf.push(delta)
          callbacks.onContent(delta)
        },
        onReasoning: (delta) => {
          armIdle()
          reasoningChars += delta.length
          callbacks.onReasoning?.(delta)
        },
        onToolCalls: (calls) => {
          armIdle()
          toolCallCount += calls.length
          callbacks.onToolCalls?.(calls)
        },
        onWarning: (msg) => {
          logBus.warn('llm', msg)
        },
        onUsage: (usage) => {
          lastUsage = usage
          callbacks.onUsage?.(usage)
        },
      },
    )
    logBus.info(
      'llm',
      `请求完成 (session-stream) content=${contentChars}字${toolCallCount > 0 ? ` tools=${toolCallCount}` : ''} reasoning=${reasoningChars}字 耗时=${Math.round((Date.now() - startedAt) / 1000)}s${cacheNote(lastUsage)}`,
      contentBuf.join('').slice(0, 300),
    )
  } finally {
    externalSignal?.removeEventListener('abort', onExternalAbort)
    if (idleTimer) clearTimeout(idleTimer)
    clearTimeout(hardTimer)
  }
}

export async function callLLMStream(
  request: LLMRequest,
  streamId: string,
  sender: BrowserWindow['webContents'],
): Promise<void> {
  const settings = resolveSettings(request)
  const adapter = chooseAdapter(settings)
  const controller = new AbortController()
  activeStreams.set(streamId, controller)
  const STREAM_IDLE_MS = 90_000
  const STREAM_HARD_CAP_MS = 600_000
  const startedAt = Date.now()
  let lastUsage: LLMUsage | undefined
  let toolCallCount = 0
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const hardTimer = setTimeout(() => {
    logBus.warn('llm', `流总时长超过硬上限，强制中断 (id=${streamId})`)
    controller.abort()
  }, STREAM_HARD_CAP_MS)
  const armIdle = (): void => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      logBus.warn('llm', `流空闲超过 ${STREAM_IDLE_MS / 1000}s，判定挂起并中断 (id=${streamId})`)
      controller.abort()
    }, STREAM_IDLE_MS)
  }
  armIdle()

  logBus.info(
    'llm',
    `请求开始 (stream id=${streamId}) provider=${settings.provider} model=${settings.modelName}`,
    describeRequest(request),
  )

  const emit = (event: LlmStreamEvent): void => {
    sender.send(IpcChannels.llm.stream, event)
  }

  let contentChars = 0
  let reasoningChars = 0
  const contentBuf: string[] = []

  try {
    await adapter.chatStream(
      { messages: toApiMessages(request.messages), config: settings, signal: controller.signal, tools: request.tools, toolChoice: request.toolChoice },
      {
        onContent: (delta) => {
          armIdle()
          contentChars += delta.length
          contentBuf.push(delta)
          emit({ type: 'chunk', streamId, delta })
        },
        onReasoning: (delta) => {
          armIdle()
          reasoningChars += delta.length
          emit({ type: 'reasoning', streamId, delta })
        },
        onToolCalls: (calls) => {
          armIdle()
          toolCallCount += calls.length
          emit({ type: 'tool_calls', streamId, calls })
        },
        onWarning: (msg) => {
          logBus.warn('llm', msg)
        },
        onUsage: (usage) => {
          lastUsage = usage
          emit({ type: 'usage', streamId, usage })
        },
      },
    )
    emit({ type: 'done', streamId })
    logBus.info(
      'llm',
      `请求完成 (stream id=${streamId}) content=${contentChars}字${toolCallCount > 0 ? ` tools=${toolCallCount}` : ''} reasoning=${reasoningChars}字 耗时=${Math.round((Date.now() - startedAt) / 1000)}s${cacheNote(lastUsage)}`,
      contentBuf.join('').slice(0, 300),
    )
  } catch (err) {
    if (isAbortError(err)) {
      emit({ type: 'done', streamId })
      logBus.warn('llm', `请求中断 (stream id=${streamId})`)
    } else {
      emit({ type: 'error', streamId, error: getErrorMessage(err) })
      logBus.error(
        'llm',
        `请求失败 (stream id=${streamId}): ${getErrorMessage(err)}`,
        getErrorStack(err),
      )
    }
  } finally {
    if (idleTimer) clearTimeout(idleTimer)
    clearTimeout(hardTimer)
    activeStreams.delete(streamId)
  }
}
