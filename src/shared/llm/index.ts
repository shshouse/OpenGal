import type { LLMConfig } from '../app/config'
import type { EmotionTag } from '../role'

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool'

export interface TextContentPart {
  type: 'text'
  text: string
}

export interface ImageContentPart {
  type: 'image_url'
  image_url: { url: string }
}

export type MessageContentPart = TextContentPart | ImageContentPart
export type MessageContent = string | MessageContentPart[]

export interface ToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface ToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface ChatMessage {
  role: ChatRole
  content: MessageContent
  tool_calls?: ToolCall[]
  tool_call_id?: string
  name?: string
  dbId?: number
  roomId?: string
  speakerId?: string
  speakerName?: string
  emotion?: EmotionTag | string
  rawPerformance?: string
  voiceUrl?: string
  voiceRelPath?: string
  voiceDurationMs?: number
  ts?: number
  clientId?: string
  translation?: string
  translationLang?: string
  contextTag?: 'summary' | 'env' | 'intent' | 'state'
}

export interface LLMRequest {
  messages: ChatMessage[]
  overrides?: Partial<LLMConfig>
  // main=表达层（台词）；sub=判断层（导演/记忆等），未配置副手时回退主模型
  slot?: 'main' | 'sub'
  tools?: ToolDefinition[]
  toolChoice?: unknown
}

export interface LLMUsage {
  promptTokens: number
  completionTokens?: number
  totalTokens?: number
  /** 命中服务端前缀缓存的 token 数，用于观察缓存利用率 */
  cachedTokens?: number
}

export interface LLMResponse {
  content: string
  /** 模型返回的思考内容（reasoning_content 或 <think> 块），不参与台词。 */
  reasoning?: string
  toolCalls?: ToolCall[]
  usage?: LLMUsage
}

export interface LLMDialogueItem {
  text: string
  emotion?: EmotionTag | string
  action?: string
  [key: string]: unknown
}

/** 一次 LLM 请求的全部流事件，按 type 判别；同一 streamId 的事件保证按序到达。 */
export type LlmStreamEvent =
  | { type: 'chunk'; streamId: string; delta: string }
  | { type: 'reasoning'; streamId: string; delta: string }
  | { type: 'tool_calls'; streamId: string; calls: ToolCall[] }
  | { type: 'usage'; streamId: string; usage: LLMUsage }
  | { type: 'done'; streamId: string }
  | { type: 'error'; streamId: string; error: string }
