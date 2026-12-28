import type { ChatMessage, MessageContent } from '@shared/llm'

export const BLOCK_COMPACTION_HIGH_WATER = 0.8
export const BLOCK_COMPACTION_TARGET_RATIO = 0.45
export const BLOCK_PROTECT_HEAD_MESSAGES = 4
export const MAX_SUMMARY_CHUNK_TOKENS = 24_000

export function extractPlainMessageText(content: MessageContent): string {
  return typeof content === 'string'
    ? content
    : content.map((p) => (p.type === 'text' ? p.text : '[图片]')).join(' ')
}

export function rawEstimateTextTokens(text: string): number {
  let tokens = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0x4e00 && code <= 0x9fff) {
      tokens += 2
    } else if (code >= 0x3000 && code <= 0x303f) {
      tokens += 1
    } else {
      tokens += 0.25
    }
  }
  return Math.ceil(tokens)
}

export function estimateChatMessageTokens(message: ChatMessage, calibration = 1): number {
  return Math.ceil((rawEstimateTextTokens(extractPlainMessageText(message.content)) + 8) * calibration)
}

export function sanitizeHistoryMessageForPrefix(message: ChatMessage): ChatMessage | null {
  if (message.role === 'system') return null
  if (message.role === 'assistant' && message.rawPerformance?.trim() && typeof message.content === 'string') {
    return {
      role: 'assistant',
      content: message.rawPerformance,
      ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}),
    }
  }
  return {
    role: message.role,
    content: message.content,
    ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}),
    ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
    ...(message.name ? { name: message.name } : {}),
  }
}

export function formatSummariesBlock(summaryTexts: readonly string[]): string | null {
  const cleaned = summaryTexts.map((t) => t.trim()).filter(Boolean)
  if (cleaned.length === 0) return null
  return ['【既往对话分段归档摘要】', ...cleaned.map((seg, i) => `[片段 ${i + 1}] ${seg}`)].join('\n')
}

export interface FrozenPrefixInput {
  staticSystemPrompt: string
  summaryTexts: readonly string[]
  priorHistory: readonly ChatMessage[]
}

export function sanitizeHistoryImages(messages: readonly ChatMessage[]): ChatMessage[] {
  const hasImages = (m: ChatMessage): boolean =>
    Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url')
  let lastImageIdx = -1
  messages.forEach((m, i) => {
    if (m.role === 'user' && hasImages(m)) lastImageIdx = i
  })
  return messages.map((m, i) => {
    if (m.role !== 'user' || !Array.isArray(m.content) || i === lastImageIdx) return m
    const texts = m.content.filter((p) => p.type === 'text').map((p) => p.text)
    const imageCount = m.content.filter((p) => p.type === 'image_url').length
    const marker = imageCount > 0 ? `[图片×${imageCount}]` : ''
    return { ...m, content: [...texts, marker].filter(Boolean).join('\n') }
  })
}

/**
 * 构建主对话与后台 Life 循环共用的严格字节级恒定前缀：
 * [1. 静态 System Prompt] -> [2. 只增不改写分段摘要] -> [3. 已持久化未归档历史消息]
 */
export function buildFrozenPrefixMessages(input: FrozenPrefixInput): ChatMessage[] {
  const out: ChatMessage[] = [{ role: 'system', content: input.staticSystemPrompt }]
  const summaryBlock = formatSummariesBlock(input.summaryTexts)
  if (summaryBlock) {
    out.push({ role: 'system', content: summaryBlock, contextTag: 'summary' })
  }
  for (const msg of sanitizeHistoryImages(input.priorHistory)) {
    const clean = sanitizeHistoryMessageForPrefix(msg)
    if (clean) out.push(clean)
  }
  return out
}

/** 在冻结前缀末尾拼装当轮聊天请求（末端始终为 user 消息，兼容全部网关且前段 100% 命中前缀复用） */
export function assembleChatTurnMessages(input: {
  frozenPrefix: readonly ChatMessage[]
  dynamicTail?: string | null
  latestUserMessage: ChatMessage
}): ChatMessage[] {
  const out: ChatMessage[] = [...input.frozenPrefix]
  if (input.dynamicTail?.trim()) {
    out.push({
      role: 'system',
      content: input.dynamicTail.trim(),
      contextTag: 'state',
    })
  }
  const cleanUser = sanitizeHistoryMessageForPrefix(input.latestUserMessage) ?? {
    role: 'user',
    content: input.latestUserMessage.content,
  }
  out.push(cleanUser)
  return out
}

/** 在同一套冻结前缀末尾拼装无痕 Life 自主思考请求（推理完不落入历史，直接复用主对话已预热的前缀） */
export function assembleLifeTickFromPrefix(input: {
  frozenPrefix: readonly ChatMessage[]
  lifeTailPrompt: string
}): ChatMessage[] {
  return [
    ...input.frozenPrefix,
    {
      role: 'user',
      content: input.lifeTailPrompt,
      contextTag: 'intent',
    },
  ]
}

export function buildChunkSummaryPrompt(messages: readonly ChatMessage[]): ChatMessage[] {
  const transcriptLines = messages.map((m) => {
    const who = m.role === 'user' ? '对方' : '角色'
    const text = extractPlainMessageText(m.content).replace(/\s+/g, ' ').trim().slice(0, 600)
    return `${who}: ${text}`
  })

  return [
    {
      role: 'system',
      content:
        '请将以下这一段新增对话历史浓缩为一段连贯、具体的阶段摘要（200-400字），完整保留关键事实、重要约定、话题结论与双方情感变化。只针对本段新增对话归纳，输出纯文本，不要 JSON 或列表标题。',
    },
    {
      role: 'user',
      content: transcriptLines.join('\n'),
    },
  ]
}

export function splitCompactionChunk(
  chunk: readonly ChatMessage[],
  capTokens = MAX_SUMMARY_CHUNK_TOKENS,
  calibration = 1,
): ChatMessage[][] {
  if (chunk.length === 0) return []
  const cap = Math.max(1, capTokens)
  const pieces: ChatMessage[][] = []
  let current: ChatMessage[] = []
  let currentTokens = 0

  for (const msg of chunk) {
    const tokens = estimateChatMessageTokens(msg, calibration)
    // tool 消息不能作为分段首条，否则脱离前置 tool_calls 上下文
    if (current.length > 0 && msg.role !== 'tool' && currentTokens + tokens > cap) {
      pieces.push(current)
      current = [msg]
      currentTokens = tokens
    } else {
      current.push(msg)
      currentTokens += tokens
    }
  }
  if (current.length > 0) pieces.push(current)
  return pieces
}

export interface BlockCompactionPlan {
  fromIndex: number
  toIndex: number
  chunkToSummarize: ChatMessage[]
  remainingHistory: ChatMessage[]
  chunkSummaryPrompt: ChatMessage[]
}

/**
 * 台阶式块归档规划器：
 * 平时绝不逐条滑窗丢弃头部消息（避免整段历史左移导致每轮 0% 前缀复用）；
 * 仅当未归档历史超过高水位（80%）时，一次性切出前段连续块（压回 45% 水位）单独生成一段新摘要。
 */
export function planBlockCompaction(input: {
  history: readonly ChatMessage[]
  turnBudget: number
  staticPrefixTokens: number
  calibration?: number
  protectHead?: number
}): BlockCompactionPlan | null {
  const calibration = input.calibration ?? 1
  const protectHead = input.protectHead ?? 0
  const historyTokens = input.history.reduce(
    (sum, m) => sum + estimateChatMessageTokens(m, calibration),
    0,
  )
  const highWaterTokens = Math.floor(input.turnBudget * BLOCK_COMPACTION_HIGH_WATER) - input.staticPrefixTokens
  if (historyTokens <= highWaterTokens || input.history.length <= protectHead + 4) {
    return null
  }

  const targetHistoryTokens = Math.max(
    2000,
    Math.floor(input.turnBudget * BLOCK_COMPACTION_TARGET_RATIO) - Math.floor(input.staticPrefixTokens * 0.5),
  )

  let tailTokens = 0
  let cutIndex = input.history.length
  while (cutIndex > protectHead && tailTokens < targetHistoryTokens) {
    cutIndex--
    const msg = input.history[cutIndex]
    if (!msg) break
    tailTokens += estimateChatMessageTokens(msg, calibration)
  }

  // 确保切分边界不落在孤立的 tool 消息中间，保持剩余历史首条是合法的 user/assistant
  while (cutIndex < input.history.length && input.history[cutIndex]?.role === 'tool') {
    cutIndex++
  }

  if (cutIndex <= protectHead) return null
  const chunkToSummarize = input.history.slice(protectHead, cutIndex)
  if (chunkToSummarize.length < 2) return null

  const remainingHistory = [...input.history.slice(0, protectHead), ...input.history.slice(cutIndex)]
  const chunkSummaryPrompt = buildChunkSummaryPrompt(chunkToSummarize)

  return {
    fromIndex: protectHead,
    toIndex: cutIndex,
    chunkToSummarize,
    remainingHistory,
    chunkSummaryPrompt,
  }
}
