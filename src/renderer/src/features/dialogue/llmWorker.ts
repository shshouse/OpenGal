import {
  assembleChatTurnMessages,
  buildFrozenPrefixMessages,
} from '@core/context/cacheContext'
import { buildDynamicContextBlock, buildSystemPrompt } from '@shared/role/prompt'
import { SpeechStreamParser, extractAssistantDisplayText } from '@shared/dialogue/protocol'
import { isRoleRunning } from '@shared/role/runtime'
import { SCREEN_FALLBACK_MARKER, SCREEN_FRAME_MARKER, SCREEN_SHEET_MARKER } from '@shared/presence/screen'
import { useRoleRuntimeStore } from '@/features/role/roleRuntimeStore'
import type { ChatMessage, LLMDialogueItem, MessageContentPart, ToolCall, ToolDefinition } from '@shared/types'
import type { LLMDialogMessage, UserInputMessage } from '@shared/dialogue/messages'
import { useChatStore } from '@/features/chat/chatStore'
import { useToolCallsStore, type ToolCallRecord } from '@/features/tools/toolCallsStore'
import { useLogsStore } from '@/features/logs/logsStore'
import { getAvailableExpressions, getAvailableMotionGroups, getStageSnapshot } from '@/features/live2d/live2dBus'
import { isSpeaking } from '@/features/speech/uiHandlers'
import { getMemorySnapshot, setMemorySnapshot } from '@/features/memory/snapshot'
import { pipelineBus } from '@/features/pipeline/pipelineBus'
import { getActiveRoleCard } from '@/features/pipeline/activeCard'
import { useRoleStore } from '@/features/role/roleStore'
import {
  computeContextUsage,
  estimateTokens,
  messageText,
  promptRawTokens,
  recordPromptUsage,
  type ContextUsage,
} from './llmContext'
import { compactHistoryByStep, getCachedSummariesText } from './llmCompression'
import { fetchEnvBlock } from './llmEnv'
import { getErrorMessage } from '@shared/app/errors'

let counter = 0
let currentStreamId: string | null = null
let bound = false
let unsubscribers: Array<() => void> = []
let accumulatedReasoning = ''
let accumulatedRaw = ''
let displayTextThisTurn = ''
let latencyTurnStart = 0
let firstTokenLogged = false
let firstDialogLogged = false

async function fetchRelevantMemory(roleId: string, context: string): Promise<string | null> {
  try {
    const res = await window.opengal.memory.getRelevant(roleId, context.slice(0, 500))
    if (res.success && res.data?.block) {
      setMemorySnapshot(roleId, res.data.block)
      return res.data.block
    }
    if (!res.success) {
      useLogsStore.getState().appendLocal('warn', 'memory', `向量记忆检索失败: ${res.error ?? 'unknown'}`)
    }
  } catch (err) {
    useLogsStore.getState().appendLocal('warn', 'memory', `向量记忆检索异常: ${getErrorMessage(err)}`)
  }
  return getMemorySnapshot(roleId) ?? null
}

let pendingPromptRawTokens = 0

export function getLastRawResponse(): string {
  return accumulatedRaw
}

/** 优先采用磁盘静态解析出的确定性表情与动作，彻底隔离前端立绘抽屉展开/收起对 System Prompt 前缀的影响 */
function resolveStaticCapabilities(cardId: string | null | undefined): {
  expressions: string[]
  motions: string[]
  motionLabels?: Record<string, string>
} {
  const entry = useRoleStore.getState().list.find((item) => item.id === cardId)
  if (entry?.staticCapabilities) {
    return {
      expressions: entry.staticCapabilities.expressions,
      motions: entry.staticCapabilities.motions,
      motionLabels: entry.staticCapabilities.motionLabels,
    }
  }
  const fromSprite = Object.keys(entry?.spriteFrames?.emotions ?? {})
  return {
    expressions: fromSprite.length ? fromSprite : getAvailableExpressions(),
    motions: getAvailableMotionGroups(),
  }
}

export function getContextUsage(): ContextUsage | null {
  const card = getActiveRoleCard()
  if (!card) return null
  const history = useChatStore.getState().messages
  const caps = resolveStaticCapabilities(card.id)
  const memoryBlock = getMemorySnapshot(card.id) ?? undefined
  const systemContent = buildSystemPrompt(card, caps.motions, undefined, true, caps.expressions, {
    omitDynamic: true,
    motionLabels: caps.motionLabels,
  })
  return computeContextUsage(systemContent, memoryBlock, history, resolveTurnBudget(), getCachedSummariesText())
}

let globalContextWindow: number | null = null

export function setGlobalContextWindow(n: number): void {
  globalContextWindow = n
}

// 上下文窗口：模型物理窗口，用于显示上限
function resolveContextWindow(): number {
  return getActiveRoleCard()?.llm?.contextWindow ?? globalContextWindow ?? 1048576
}

// 每轮实际发送预算：默认按 1M 窗口设计，超出再靠 50% 阈值压缩
const MAX_TURN_BUDGET = 1_048_576

function resolveTurnBudget(): number {
  return Math.min(resolveContextWindow(), MAX_TURN_BUDGET)
}

const MAX_TOOL_ROUNDS = 5
const MAX_RETRIES = 1
const RETRY_BASE_MS = 2000
const TURN_DEADLINE_MS = 5 * 60_000

function isRetryableError(error: string): boolean {
  return /timeout|network|ECONNRESET|502|503|504|rate limit|overloaded/i.test(error)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function logLatency(stage: string): void {
  if (latencyTurnStart <= 0) return
  useLogsStore
    .getState()
    .appendLocal('info', 'latency', `${stage} +${Math.round(performance.now() - latencyTurnStart)}ms`)
}

export function startLLMWorker(): () => void {
  if (bound) {
    return stopLLMWorker
  }
  bound = true
  const parser = new SpeechStreamParser()

  let dialogCountThisTurn = 0
  let turnSeq = 0

  const emitDialog = (item: LLMDialogueItem): void => {
    const card = getActiveRoleCard()
    dialogCountThisTurn++
    displayTextThisTurn += item.text
    if (!firstDialogLogged && latencyTurnStart > 0) {
      firstDialogLogged = true
      logLatency('firstDialog')
    }
    pipelineBus.emit('llm:dialog', {
      ...toDialogMessage(item, latencyTurnStart),
      segmentId: crypto.randomUUID(),
      roleId: card?.id,
      language: card?.language,
    })
  }

  const offUserInput = pipelineBus.on('user:input', (input: UserInputMessage) => {
    const card = getActiveRoleCard()
    if (!card) {
      pipelineBus.emit('llm:done', { ok: false, error: 'No active role card' })
      return
    }
    if (!isRoleRunning(useRoleRuntimeStore.getState().byId, card.id)) return
    if (currentStreamId) {
      try {
        void window.opengal.llm.abortStream(currentStreamId)
      } catch {
        /* ignore */
      }
    }
    resetForNewAttempt()

    const myTurn = ++turnSeq
    void runTurn(input.text, myTurn, input.systemPrompt).catch((err: Error) => {
      if (myTurn !== turnSeq) return
      currentStreamId = null
      pipelineBus.emit('llm:done', { ok: false, error: err.message })
    })
  })

  async function runTurn(userText: string, myTurn: number, systemPrompt?: string): Promise<void> {
    const card = getActiveRoleCard()
    if (!card) return
    const stale = (): boolean => myTurn !== turnSeq
    const turnStartedAt = Date.now()
    void window.opengal.runtime?.notifyUserActivity?.(card.id)?.catch(() => {})
    const history = useChatStore.getState().messages
    const caps = resolveStaticCapabilities(card.id)
    const [memoryBlock, toolsResp, stateResp, envMsg] = await Promise.all([
      fetchRelevantMemory(card.id, userText),
      window.opengal.tools.list(),
      window.opengal.role.getState
        ? window.opengal.role.getState(card.id).catch(() => null)
        : Promise.resolve(null),
      fetchEnvBlock(),
    ])
    if (stale()) return
    const tools: ToolDefinition[] = toolsResp.success && toolsResp.data ? toolsResp.data : []
    const selfState = stateResp && stateResp.success ? (stateResp.data ?? null) : null
    const live = getStageSnapshot()
    const activeEntry = useRoleStore.getState().getActive()
    const stage = {
      outfit:
        activeEntry?.outfitEntries?.find((item) => item.id === activeEntry.activeOutfitId)?.name ??
        activeEntry?.activeOutfitId ??
        null,
      expression: live.expression,
      motion: live.motion,
      speaking: isSpeaking(),
    }
    const systemContent = buildSystemPrompt(
      card,
      caps.motions,
      undefined,
      tools.length > 0,
      caps.expressions,
      { omitDynamic: true, motionLabels: caps.motionLabels },
    )
    const compacted = await compactHistoryByStep(
      card.id,
      history,
      resolveTurnBudget(),
      estimateTokens(systemContent),
      stale,
    )
    if (stale()) return

    const envText = envMsg ? messageText(envMsg) : undefined
    const dynamicContext = buildDynamicContextBlock({
      envText,
      selfState,
      stage,
      memoryBlock: memoryBlock ?? undefined,
    })

    // 若主动搭话（systemPrompt intent）触发，本轮末条为 intent；否则拆分历史中刚追加的最新 user 消息放到动态尾块之后
    const hasTrailingUser =
      !systemPrompt &&
      compacted.history.length > 0 &&
      compacted.history[compacted.history.length - 1]?.role === 'user'
    const priorHistory = hasTrailingUser
      ? compacted.history.slice(0, -1)
      : compacted.history
    const latestUserMessage: ChatMessage = systemPrompt
      ? { role: 'user', content: systemPrompt, contextTag: 'intent' }
      : hasTrailingUser
        ? compacted.history[compacted.history.length - 1]!
        : { role: 'user', content: userText }

    const frozenPrefix = buildFrozenPrefixMessages({
      staticSystemPrompt: systemContent,
      summaryTexts: compacted.summaryTexts,
      priorHistory,
    })
    let messagesForLLM: ChatMessage[] = assembleChatTurnMessages({
      frozenPrefix,
      dynamicTail: dynamicContext,
      latestUserMessage,
    })

    pendingPromptRawTokens = promptRawTokens(messagesForLLM)
    const firstResult = await runStreamRoundWithRetry(messagesForLLM, tools, stale)
    if (stale()) return
    if (!firstResult.ok) {
      currentStreamId = null
      pipelineBus.emit('llm:done', { ok: false, error: firstResult.error })
      return
    }
    if (!firstResult.toolCalls || firstResult.toolCalls.length === 0) {
      finalizeAndEmit(accumulatedRaw, parser, () => parser.flush().forEach(emitDialog))
      return
    }
    // 工具调用前已生成的短句先吐出来，避免被后续非流式续传覆盖
    parser.flush().forEach(emitDialog)
    messagesForLLM = messagesForLLM.concat([
      {
        role: 'assistant',
        content: firstResult.assistantContent,
        tool_calls: firstResult.toolCalls,
      },
    ])

    let lastRoundSigs = ''
    let repeatStreak = 0

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      if (stale()) return
      if (Date.now() - turnStartedAt > TURN_DEADLINE_MS) {
        currentStreamId = null
        pipelineBus.emit('llm:done', { ok: false, error: '本轮对话超时（工具循环过长），已终止' })
        return
      }

      const lastMessage = messagesForLLM[messagesForLLM.length - 1]
      const prevToolCalls = lastMessage?.tool_calls ?? []
      const roundSigs = prevToolCalls
        .map((tc) => `${tc.function.name}:${tc.function.arguments}`)
        .join('|')

      const toolMessages: ChatMessage[] = []
      const imageMessages: ChatMessage[] = []

      if (roundSigs && roundSigs === lastRoundSigs) {
        repeatStreak++
        if (repeatStreak >= 2) {
          useLogsStore.getState().appendLocal('warn', 'llm-worker', '工具连续重复调用，判定循环停滞，终止本轮')
          currentStreamId = null
          pipelineBus.emit('llm:done', { ok: false, error: '工具循环停滞（连续相同调用），已终止' })
          return
        }
        for (const tc of prevToolCalls) {
          toolMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function.name,
            content: '重复调用已拦截：与上一轮完全相同的工具调用，不会重复执行。请勿再重试同一调用，直接基于已有结果回复用户。',
          })
        }
      } else {
        repeatStreak = 0
        for (const tc of prevToolCalls) {
          const start = performance.now()
          const exec = await window.opengal.tools.execute(tc.function.name, tc.function.arguments)
          if (stale()) return
          const durationMs = Math.round(performance.now() - start)
          let resultContent: string
          let ok = true
          if (exec.success && exec.data) {
            if (exec.data.ok) {
              resultContent = exec.data.result
            } else {
              resultContent = `工具执行失败: ${exec.data.error}`
              ok = false
            }
          } else {
            resultContent = `工具执行失败: ${exec.error}`
            ok = false
          }
          let parsedArgs: Record<string, unknown> = {}
          try {
            parsedArgs = JSON.parse(tc.function.arguments) as Record<string, unknown>
          } catch {
            parsedArgs = { _raw: tc.function.arguments }
          }
          const record: ToolCallRecord = {
            id: tc.id,
            name: tc.function.name,
            args: parsedArgs,
            ok,
            result: resultContent,
            durationMs,
          }
          useToolCallsStore.getState().add(record)
          pipelineBus.emit('llm:reasoning', {
            delta: `[tool:${tc.function.name}] ${resultContent.slice(0, 200)}${resultContent.length > 200 ? '…' : ''}\n`,
            accumulated: '',
          })
          const isSheet = resultContent.startsWith(SCREEN_SHEET_MARKER)
          const isFallback = resultContent.startsWith(SCREEN_FALLBACK_MARKER)
          if (
            ok &&
            (isSheet || isFallback || resultContent.startsWith(SCREEN_FRAME_MARKER))
          ) {
            const marker = isSheet ? SCREEN_SHEET_MARKER : isFallback ? SCREEN_FALLBACK_MARKER : SCREEN_FRAME_MARKER
            toolMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: isSheet
                ? '已取得屏幕画面，图片见紧随其后的消息。'
                : isFallback
                  ? '只拍到此刻一帧，图片见紧随其后的消息。'
                  : '已拍摄屏幕截图，图片见紧随其后的消息。',
            })
            imageMessages.push({
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: isSheet
                    ? '[系统注入的连续屏幕画面：一张拼图，格子按时间从左到右、从上到下排列，用来看这段时间发生了什么]'
                    : isFallback
                      ? '[系统注入的屏幕截图：只有用户此刻的一帧，没有这段时间的回放。不要描述「刚才发生了什么」，也不要把这一帧当作录像]'
                      : '[系统注入的屏幕截图，供你查看用户当前屏幕]',
                },
                { type: 'image_url', image_url: { url: resultContent.slice(marker.length) } },
              ] as MessageContentPart[],
            })
          } else {
            toolMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: resultContent,
            })
          }
        }
      }
      lastRoundSigs = roundSigs
      messagesForLLM = messagesForLLM.concat(toolMessages, imageMessages)

      const roundRawTokens = promptRawTokens(messagesForLLM)
      const nonStream = await window.opengal.llm.chat({
        messages: messagesForLLM,
        overrides: card.llm,
        tools,
        toolChoice: 'auto',
      })
      if (stale()) return
      if (!nonStream.success) {
        currentStreamId = null
        pipelineBus.emit('llm:done', { ok: false, error: nonStream.error || 'Tool 续传失败' })
        return
      }
      const data = nonStream.data!
      if (data.usage) recordPromptUsage(data.usage, roundRawTokens)
      const assistantContent = data.content || ''
      const toolCalls = data.toolCalls

      const tmpParser = new SpeechStreamParser()
      for (const it of tmpParser.feed(assistantContent)) emitDialog(it)
      for (const it of tmpParser.flush()) emitDialog(it)

      if (toolCalls && toolCalls.length > 0) {
        messagesForLLM = messagesForLLM.concat([
          { role: 'assistant', content: assistantContent, tool_calls: toolCalls },
        ])
        continue
      }
      accumulatedRaw = assistantContent
      finalizeAndEmit(assistantContent, parser, () => {})
      return
    }

    currentStreamId = null
    pipelineBus.emit('llm:done', { ok: false, error: `工具循环超过 ${MAX_TOOL_ROUNDS} 轮，已强制终止` })
  }

  async function runStreamRoundWithRetry(
    messages: ChatMessage[],
    tools: ToolDefinition[],
    stale: () => boolean,
  ): Promise<
    | { ok: true; assistantContent: string; toolCalls: ToolCall[] | undefined }
    | { ok: false; error: string }
  > {
    let lastError = ''
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (stale()) return { ok: false, error: 'Reply interrupted' }
      if (attempt > 0) {
        const delay = RETRY_BASE_MS * Math.pow(2, attempt - 1)
        useLogsStore.getState().appendLocal('info', 'llm-worker', `LLM 请求重试 ${attempt}/${MAX_RETRIES}，等待 ${delay}ms`)
        await sleep(delay)
      }
      if (stale()) return { ok: false, error: 'Reply interrupted' }
      const result = await runStreamRound(messages, tools)
      if (result.ok) return result
      lastError = result.error
      if (!isRetryableError(result.error)) break
    }
    return { ok: false, error: lastError }
  }

  function resetForNewAttempt(): void {
    parser.reset()
    accumulatedReasoning = ''
    accumulatedRaw = ''
    displayTextThisTurn = ''
    dialogCountThisTurn = 0
    latencyTurnStart = performance.now()
    firstTokenLogged = false
    firstDialogLogged = false
    useToolCallsStore.getState().clear()
    currentStreamId = `stream_${++counter}_${Date.now()}`
  }

  function finalizeAndEmit(
    rawContent: string,
    p: SpeechStreamParser,
    flush: () => void,
  ): void {
    flush()
    if (dialogCountThisTurn === 0) {
      const raw = (rawContent || accumulatedRaw).trim()
      const reasoning = accumulatedReasoning.trim()
      if (raw) {
        const text = extractAssistantDisplayText(raw)
        if (text) {
          useLogsStore
            .getState()
            .appendLocal(
              'warn',
              'llm-worker',
              'LLM 未按台词格式输出，已用 fallback 包装为单条 text',
              raw.slice(0, 2000),
            )
          emitDialog({ text })
        } else {
          useLogsStore
            .getState()
            .appendLocal('warn', 'llm-worker', 'LLM 输出没有可播放的台词', raw.slice(0, 2000))
        }
      } else if (reasoning) {
        useLogsStore
          .getState()
          .appendLocal(
            'warn',
            'llm-worker',
            'LLM content 通道为空，用 reasoning 通道兜底（建议关闭思考模式或调高 max_tokens）',
            reasoning.slice(0, 2000),
          )
        emitDialog({ text: reasoning })
      } else {
        useLogsStore
          .getState()
          .appendLocal('error', 'llm-worker', 'LLM 本轮返回空')
      }
    } else {
      useLogsStore
        .getState()
        .appendLocal('info', 'llm-worker', `本轮解析出 ${dialogCountThisTurn} 条 dialog`)
    }
    logLatency('llmDone')
    currentStreamId = null
    pipelineBus.emit('llm:done', { ok: true, displayText: displayTextThisTurn })
  }

  const offStream = window.opengal.llm.onStream((event) => {
    if (event.streamId !== currentStreamId) return
    switch (event.type) {
      case 'chunk': {
        if (!firstTokenLogged) {
          firstTokenLogged = true
          logLatency('firstToken')
        }
        accumulatedRaw += event.delta
        for (const item of parser.feed(event.delta)) emitDialog(item)
        break
      }
      case 'reasoning':
        accumulatedReasoning += event.delta
        pipelineBus.emit('llm:reasoning', { delta: event.delta, accumulated: accumulatedReasoning })
        break
      case 'usage':
        recordPromptUsage(event.usage, pendingPromptRawTokens)
        pendingPromptRawTokens = 0
        break
      case 'error':
        useLogsStore.getState().appendLocal('error', 'llm-worker', `LLM 流错误: ${event.error}`)
        break
    }
  })

  const offAbort = pipelineBus.on('pipeline:abort', () => {
    turnSeq++
    const wasStreaming = currentStreamId !== null
    if (currentStreamId) {
      try {
        void window.opengal.llm.abortStream(currentStreamId)
      } catch {
        /* ignore */
      }
      currentStreamId = null
    }
    parser.reset()
    if (wasStreaming) {
      pipelineBus.emit('llm:done', { ok: true })
    }
  })

  unsubscribers = [offUserInput, offStream, offAbort]
  return stopLLMWorker
}

async function runStreamRound(
  messages: ChatMessage[],
  tools: ToolDefinition[],
): Promise<
  | { ok: true; assistantContent: string; toolCalls: ToolCall[] | undefined }
  | { ok: false; error: string }
> {
  return new Promise((resolve) => {
    let assistantContent = ''
    let capturedToolCalls: ToolCall[] | undefined
    const localUnsubs: Array<() => void> = []

    const startId = currentStreamId

    const offStream = window.opengal.llm.onStream((event) => {
      if (event.streamId !== startId) return
      switch (event.type) {
        case 'chunk':
          assistantContent += event.delta
          break
        case 'tool_calls':
          capturedToolCalls = event.calls
          break
        case 'done':
          cleanup()
          resolve({ ok: true, assistantContent, toolCalls: capturedToolCalls })
          break
        case 'error':
          cleanup()
          resolve({ ok: false, error: event.error })
          break
      }
    })
    localUnsubs.push(offStream)

    function cleanup(): void {
      for (const off of localUnsubs) off()
    }

    void window.opengal.llm
      .chatStream(
        { messages, overrides: getActiveRoleCard()?.llm, tools, toolChoice: 'auto' },
        startId!,
      )
      .then((result) => {
        if (!result.success) {
          cleanup()
          resolve({ ok: false, error: result.error || 'Stream init failed' })
        }
      })
      .catch((err: Error) => {
        cleanup()
        resolve({ ok: false, error: err.message })
      })
  })
}

export function stopLLMWorker(): void {
  for (const off of unsubscribers) off()
  unsubscribers = []
  bound = false
  currentStreamId = null
}

function toDialogMessage(item: LLMDialogueItem, turnStartedAt: number): LLMDialogMessage {
  const card = getActiveRoleCard()
  const msg: LLMDialogMessage = {
    name: card?.displayName ?? card?.name ?? 'assistant',
    text: item.text,
  }
  if (turnStartedAt > 0) msg.turnStartedAt = turnStartedAt
  if (typeof item.emotion === 'string' && item.emotion) msg.emotion = item.emotion
  if (typeof item.action === 'string' && item.action) {
    msg.motion = item.action
  }
  return msg
}
