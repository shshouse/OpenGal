import { randomUUID } from 'node:crypto'
import { BrowserWindow } from 'electron'
import {
  assembleChatTurnMessages,
  BLOCK_PROTECT_HEAD_MESSAGES,
  buildChunkSummaryPrompt,
  buildFrozenPrefixMessages,
  extractPlainMessageText,
  formatSummariesBlock,
  MAX_SUMMARY_CHUNK_TOKENS,
  planBlockCompaction,
  rawEstimateTextTokens,
  splitCompactionChunk,
} from '@shared/dialogue/cacheContext'
import { IpcChannels } from '@shared/app/ipc-channels'
import { getErrorMessage, isAbortError } from '@shared/app/errors'
import type {
  RoleSessionEvent,
  RoleSessionSendInput,
  RoleSessionToolRecord,
} from '@shared/dialogue/messages'
import {
  SpeechStreamParser,
  extractAssistantDisplayText,
  parsePerformance,
} from '@shared/dialogue/protocol'
import {
  SCENE_RECALL_MARKER,
  SCREEN_FALLBACK_MARKER,
  SCREEN_FRAME_MARKER,
  SCREEN_SHEET_MARKER,
} from '@shared/presence/screen'
import { buildDynamicContextBlock, buildSystemPrompt } from '@shared/role/prompt'
import type { ChatMessage, LLMUsage, MessageContentPart, ToolCall } from '@shared/types'
import { readConfig } from '../config/store'
import { logBus } from '../infra/logBus'
import { externalizeRoleMessage, inlineAttachments } from '../infra/media'
import { callLLM, streamLLM } from '../llm/client'
import { getMemoryBlock } from '../memory'
import {
  commitCompression,
  getMessageRowById,
  getRoleState,
  listLifeLogs,
  listSummaries,
  listUnarchivedMessages,
  memoryDbReady,
  messageRowToChatMessage,
  saveChatMessages,
} from '../memory/db'
import { buildEnvBlock } from '@shared/presence/envBlock'
import { resolveRolePermissions } from '@shared/app/permissions'
import { getEnvSnapshotForRole } from '../perception/envContext'
import { getOwnedRoleCard, getRoleCard } from '../role/cardLoader'
import { executeTool, getToolDefinitions } from '../tools'
import { cancelSpeech } from '../tts/client'
import { recordRoleDialogueForMemory } from './roleMemoryExtractor'
import { notifyUserActivityOnRole } from './roleRuntimePool'
import { getWitnessTodayLine } from '../witness'

const MAX_TOOL_ROUNDS = 5
const TURN_DEADLINE_MS = 5 * 60_000
export const DEFAULT_CONTEXT_BUDGET = 1_048_576

interface RoleSessionSlot {
  turnSeq: number
  abortController: AbortController | null
}

const sessionSlots = new Map<string, RoleSessionSlot>()
const tokenCalibrationByRole = new Map<string, number>()

function hasImagePart(messages: readonly ChatMessage[]): boolean {
  return messages.some(
    (m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url'),
  )
}

function updateTokenCalibration(roleId: string, promptTokens: number, rawEst: number): void {
  if (promptTokens <= 0 || rawEst <= 0) return
  const ratio = Math.min(2, Math.max(0.2, promptTokens / rawEst))
  const prev = tokenCalibrationByRole.get(roleId)
  tokenCalibrationByRole.set(roleId, prev === undefined ? ratio : prev * 0.7 + ratio * 0.3)
}

function getSlot(roleId: string): RoleSessionSlot {
  let slot = sessionSlots.get(roleId)
  if (!slot) {
    slot = { turnSeq: 0, abortController: null }
    sessionSlots.set(roleId, slot)
  }
  return slot
}

export function broadcastSessionEvent(event: RoleSessionEvent): void {
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IpcChannels.session.event, event)
      }
    }
  } catch {
    // 非 Electron 单元测试环境静默跳过窗口广播
  }
}

function buildUserMessageContent(text: string, images?: string[]): ChatMessage['content'] {
  if (!images || images.length === 0) return text
  const parts: MessageContentPart[] = []
  if (text) parts.push({ type: 'text', text })
  for (const url of images) {
    parts.push({ type: 'image_url', image_url: { url } })
  }
  return parts
}

function formatCurrentEnvText(roleId: string): string | undefined {
  try {
    return buildEnvBlock(getEnvSnapshotForRole(roleId))
  } catch {
    return undefined
  }
}

function parseScreenMarker(
  resultContent: string,
): { text: string; dataUrl: string; prompt: string } | null {
  const sceneIdx = resultContent.indexOf(SCENE_RECALL_MARKER)
  if (sceneIdx !== -1) {
    const prefix = resultContent.slice(0, sceneIdx).trim()
    return {
      text: prefix ? `${prefix}\n已找到当时保存的画面。` : '已找到当时保存的画面。',
      dataUrl: resultContent.slice(sceneIdx + SCENE_RECALL_MARKER.length),
      prompt: '[这是你当时看到并保存下来的画面，请据此回忆]',
    }
  }
  for (const [marker, label, prompt] of [
    [
      SCREEN_SHEET_MARKER,
      '已按时间顺序拼好刚才的连续屏幕画面。',
      '[工具回看的连续屏幕画面（按时间排列），请结合画面自然回应]',
    ],
    [
      SCREEN_FALLBACK_MARKER,
      '未开启常驻录屏，仅截取了此刻一帧画面。',
      '[工具拍摄的此刻屏幕单帧画面，请结合画面自然回应]',
    ],
    [
      SCREEN_FRAME_MARKER,
      '屏幕截图已获取。',
      '[工具拍摄的当前屏幕画面，请结合画面自然回应]',
    ],
  ] as const) {
    const idx = resultContent.indexOf(marker)
    if (idx !== -1) {
      return {
        text: label,
        dataUrl: resultContent.slice(idx + marker.length),
        prompt,
      }
    }
  }
  return null
}

async function maybeCompactHistoryInMain(
  roleId: string,
  history: ChatMessage[],
  summaryTexts: string[],
  turnBudget: number,
  systemTokens: number,
  isStale: () => boolean,
): Promise<{ summaryTexts: string[]; history: ChatMessage[] }> {
  const calibration = tokenCalibrationByRole.get(roleId) ?? 1
  const summaryBlock = formatSummariesBlock(summaryTexts)
  const summaryTokens = summaryBlock ? rawEstimateTextTokens(summaryBlock) : 0
  const protectHead = summaryTexts.length === 0 ? Math.min(BLOCK_PROTECT_HEAD_MESSAGES, history.length) : 0

  const plan = planBlockCompaction({
    history,
    turnBudget,
    staticPrefixTokens: Math.ceil((systemTokens + summaryTokens) * calibration),
    calibration,
    protectHead,
  })
  if (!plan) return { summaryTexts, history }

  const pieces = splitCompactionChunk(plan.chunkToSummarize, MAX_SUMMARY_CHUNK_TOKENS, calibration)
  const headMessages = history.slice(0, plan.fromIndex)
  const tailMessages = history.slice(plan.toIndex)
  const nextSummaries = [...summaryTexts]
  let totalArchived = 0
  let completedPieces = 0

  for (const piece of pieces) {
    try {
      const res = await callLLM({
        slot: 'sub',
        messages: buildChunkSummaryPrompt(piece),
        overrides: { temperature: 0.3, maxTokens: 800 },
      })
      if (isStale() || !res.content.trim()) break

      const ids = piece
        .map((m) => m.dbId)
        .filter((id): id is number => typeof id === 'number')
      const fromId = ids[0]
      const toId = ids[ids.length - 1]
      if (typeof fromId !== 'number' || typeof toId !== 'number') break

      const timestamps = piece
        .map((m) => m.ts)
        .filter((t): t is number => typeof t === 'number')
      const startTs = timestamps[0] ?? Date.now()
      const endTs = timestamps[timestamps.length - 1] ?? startTs
      const newSegment = res.content.trim()

      const committed = commitCompression(roleId, fromId, toId, {
        start_ts: startTs,
        end_ts: endTs,
        text: newSegment,
        message_count: piece.length,
      })
      if (committed.archived <= 0) break

      totalArchived += committed.archived
      nextSummaries.push(newSegment)
      completedPieces++
    } catch (err) {
      logBus.warn('session', `主进程台阶式归档摘要失败 (${roleId}): ${getErrorMessage(err)}`)
      break
    }
  }

  if (totalArchived > 0) {
    broadcastSessionEvent({
      type: 'history_compacted',
      roleId,
      archivedCount: totalArchived,
    })
    const unsummarized = pieces.slice(completedPieces).flat()
    return {
      summaryTexts: nextSummaries,
      history: [...headMessages, ...unsummarized, ...tailMessages],
    }
  }
  return { summaryTexts, history }
}

export function abortRoleSessionTurn(roleId: string): void {
  const slot = getSlot(roleId)
  slot.turnSeq++
  if (slot.abortController) {
    slot.abortController.abort()
    slot.abortController = null
  }
  cancelSpeech()
  broadcastSessionEvent({ type: 'turn_aborted', roleId })
}

export async function sendRoleSessionTurn(input: RoleSessionSendInput): Promise<{ turnId: string }> {
  const { roleId } = input
  const trimmed = (input.text ?? '').trim()
  const hasImages = Array.isArray(input.images) && input.images.length > 0
  if (!trimmed && !hasImages && !input.systemPrompt) {
    throw new Error('消息内容不能为空')
  }

  const card = getOwnedRoleCard(roleId) ?? getRoleCard(roleId)
  if (!card) throw new Error(`未找到角色: ${roleId}`)

  const slot = getSlot(roleId)
  const mySeq = ++slot.turnSeq
  if (slot.abortController) {
    slot.abortController.abort()
  }
  cancelSpeech()

  const controller = new AbortController()
  slot.abortController = controller
  const turnId = `turn_${randomUUID()}`
  const assistantClientId = `a:${randomUUID()}`
  const turnStartedAt = Date.now()
  const isStale = (): boolean => mySeq !== slot.turnSeq || controller.signal.aborted

  notifyUserActivityOnRole(roleId)
  broadcastSessionEvent({ type: 'turn_start', roleId, turnId, turnStartedAt })

  void (async () => {
    await memoryDbReady()

    // 1. 若是真实用户输入（非系统内部主动搭话指令），立即在主进程唯一落库并广播给全部窗口
    let persistedUserMsg: ChatMessage | null = null
    if (!input.systemPrompt) {
      const userTs = Date.now()
      const userClientId = input.clientId?.trim() || `u:${randomUUID()}`
      const rawUserMsg: ChatMessage = externalizeRoleMessage(roleId, {
        role: 'user',
        content: buildUserMessageContent(trimmed, input.images),
        ts: userTs,
        clientId: userClientId,
      })
      const savedIds = saveChatMessages(roleId, [rawUserMsg])
      const matchedRow =
        typeof savedIds[0] === 'number' ? getMessageRowById(roleId, savedIds[0], 'direct') : null
      persistedUserMsg = matchedRow
        ? messageRowToChatMessage(roleId, matchedRow)
        : { ...rawUserMsg, dbId: savedIds[0] }
      broadcastSessionEvent({
        type: 'message_committed',
        roleId,
        message: persistedUserMsg,
      })
    }

    if (isStale()) return

    // 2. 加载静态能力、未归档历史、分段摘要、记忆索引与陪伴工具
    const cfg = readConfig()
    const perms = resolveRolePermissions(cfg.permissions, roleId)
    const effectiveMultimodal = card.llm?.multimodal ?? cfg.llm.multimodal
    const turnBudget = card.llm?.contextWindow ?? cfg.llm.contextWindow ?? DEFAULT_CONTEXT_BUDGET
    const tools = getToolDefinitions('companion', { roleId, multimodal: effectiveMultimodal })
    const toolNames = new Set(tools.map((t) => t.function.name))
    const caps = card.staticCapabilities
    const staticSystemPrompt = buildSystemPrompt(
      card,
      caps?.motions ?? [],
      undefined,
      tools.length > 0,
      caps?.expressions ?? [],
      { omitDynamic: true, motionLabels: caps?.motionLabels, toolNames },
    )

    const [memoryBlock, selfState] = await Promise.all([
      getMemoryBlock(roleId, (trimmed || input.systemPrompt || card.name).slice(0, 500), true).catch(
        () => null,
      ),
      Promise.resolve(getRoleState(roleId)),
    ])
    if (isStale()) return

    const allHistory = listUnarchivedMessages(roleId).map((r) => messageRowToChatMessage(roleId, r))
    const rawSummaries = listSummaries(roleId).map((s) => s.text)
    const compacted = await maybeCompactHistoryInMain(
      roleId,
      allHistory,
      rawSummaries,
      turnBudget,
      rawEstimateTextTokens(staticSystemPrompt),
      isStale,
    )
    if (isStale()) return

    const hasTrailingUser =
      !input.systemPrompt &&
      compacted.history.length > 0 &&
      compacted.history[compacted.history.length - 1]?.role === 'user'
    const priorHistory = hasTrailingUser ? compacted.history.slice(0, -1) : compacted.history
    const latestUserMessage: ChatMessage = input.systemPrompt
      ? { role: 'user', content: input.systemPrompt, contextTag: 'intent' }
      : hasTrailingUser
        ? compacted.history[compacted.history.length - 1]!
        : { role: 'user', content: buildUserMessageContent(trimmed, input.images) }

    const activeOutfitName =
      card.outfitEntries?.find((o) => o.id === card.activeOutfitId)?.name ??
      card.activeOutfitId ??
      null
    const recentLifeLogs = listLifeLogs(roleId, { limit: 4 })
    const dynamicContext = buildDynamicContextBlock({
      envText: formatCurrentEnvText(roleId),
      witnessToday: perms.witness ? getWitnessTodayLine(roleId) : undefined,
      selfState,
      stage: activeOutfitName ? { outfit: activeOutfitName } : null,
      recentLifeLogs,
      memoryBlock: memoryBlock ?? undefined,
    })

    const frozenPrefix = buildFrozenPrefixMessages({
      staticSystemPrompt,
      summaryTexts: compacted.summaryTexts,
      priorHistory,
    })
    let messagesForLLM = assembleChatTurnMessages({
      frozenPrefix,
      dynamicTail: dynamicContext,
      latestUserMessage,
    })

    // 3. 流式执行与多轮工具循环
    const parser = new SpeechStreamParser()
    const roleDisplayName = card.displayName ?? card.name
    let accumulatedReasoning = ''
    let accumulatedRaw = ''
    let displayTextThisTurn = ''
    let primaryEmotion: string | undefined
    let segmentCount = 0

    const emitParsedSegment = (item: { text: string; emotion?: string; action?: string }): void => {
      if (!item.text) return
      segmentCount++
      displayTextThisTurn += item.text
      if (!primaryEmotion && item.emotion) primaryEmotion = item.emotion
      broadcastSessionEvent({
        type: 'segment',
        roleId,
        turnId,
        segmentId: randomUUID(),
        name: roleDisplayName,
        ...(card.language ? { language: card.language } : {}),
        text: item.text,
        ...(item.emotion ? { emotion: item.emotion } : {}),
        ...(item.action ? { motion: item.action } : {}),
        turnStartedAt,
        assistantClientId,
      })
    }

    const runSingleStreamRound = async (
      roundMessages: ChatMessage[],
    ): Promise<{ content: string; toolCalls?: ToolCall[]; usage?: LLMUsage }> => {
      const inlined = await inlineAttachments(roundMessages)
      const rawEst = roundMessages.reduce(
        (sum, m) => sum + rawEstimateTextTokens(extractPlainMessageText(m.content)) + 8,
        0,
      )
      let roundContent = ''
      let roundToolCalls: ToolCall[] | undefined
      let roundUsage: LLMUsage | undefined

      await streamLLM(
        {
          messages: inlined,
          overrides: card.llm,
          ...(tools.length > 0 ? { tools, toolChoice: 'auto' } : {}),
        },
        {
          onContent: (delta) => {
            if (isStale()) return
            roundContent += delta
            accumulatedRaw += delta
            for (const seg of parser.feed(delta)) emitParsedSegment(seg)
          },
          onReasoning: (delta) => {
            if (isStale()) return
            accumulatedReasoning += delta
            broadcastSessionEvent({
              type: 'reasoning',
              roleId,
              turnId,
              delta,
              accumulated: accumulatedReasoning,
            })
          },
          onToolCalls: (calls) => {
            roundToolCalls = calls
          },
          onUsage: (usage) => {
            roundUsage = usage
            if (!hasImagePart(roundMessages) && usage.promptTokens > 0 && rawEst > 0) {
              updateTokenCalibration(roleId, usage.promptTokens, rawEst)
            }
            broadcastSessionEvent({
              type: 'usage',
              roleId,
              turnId,
              usage,
              rawEstimateTokens: rawEst,
            })
          },
        },
        controller.signal,
      )
      return { content: roundContent, toolCalls: roundToolCalls, usage: roundUsage }
    }

    try {
      let roundResult = await runSingleStreamRound(messagesForLLM)
      if (isStale()) return

      let lastRoundSigs = ''
      let repeatStreak = 0

      for (
        let round = 0;
        round < MAX_TOOL_ROUNDS && roundResult.toolCalls && roundResult.toolCalls.length > 0;
        round++
      ) {
        if (Date.now() - turnStartedAt > TURN_DEADLINE_MS) {
          throw new Error('本轮对话工具调用超时，已终止')
        }
        for (const seg of parser.flush()) emitParsedSegment(seg)

        const toolCalls = roundResult.toolCalls
        messagesForLLM = [
          ...messagesForLLM,
          {
            role: 'assistant',
            content: roundResult.content,
            tool_calls: toolCalls,
          },
        ]

        const roundSigs = toolCalls.map((tc) => `${tc.function.name}:${tc.function.arguments}`).join('|')
        const toolMessages: ChatMessage[] = []
        const imageMessages: ChatMessage[] = []

        if (roundSigs && roundSigs === lastRoundSigs) {
          repeatStreak++
          if (repeatStreak >= 2) {
            throw new Error('工具连续重复相同调用，已自动终止循环')
          }
          for (const tc of toolCalls) {
            toolMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: '重复调用已拦截：与上一轮完全一致，请直接基于已有结果自然回应对方。',
            })
          }
        } else {
          repeatStreak = 0
          for (const tc of toolCalls) {
            const started = performance.now()
            const exec = await executeTool(tc.function.name, tc.function.arguments, { roleId })
            if (isStale()) return
            const durationMs = Math.round(performance.now() - started)
            let resultText = exec.ok ? exec.result : `工具执行失败: ${exec.error}`

            const screenParsed = exec.ok ? parseScreenMarker(resultText) : null
            if (screenParsed) {
              resultText = screenParsed.text
              if (effectiveMultimodal !== false) {
                imageMessages.push({
                  role: 'user',
                  content: [
                    { type: 'text', text: screenParsed.prompt },
                    { type: 'image_url', image_url: { url: screenParsed.dataUrl } },
                  ],
                })
              }
            }

            let parsedArgs: Record<string, unknown> = {}
            try {
              parsedArgs = JSON.parse(tc.function.arguments) as Record<string, unknown>
            } catch {
              parsedArgs = { _raw: tc.function.arguments }
            }

            const record: RoleSessionToolRecord = {
              id: tc.id,
              name: tc.function.name,
              args: parsedArgs,
              ok: exec.ok,
              result: resultText.slice(0, 2000),
              durationMs,
              timestamp: Date.now(),
            }
            broadcastSessionEvent({ type: 'tool_call', roleId, turnId, record })

            toolMessages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: resultText,
            })
          }
        }

        lastRoundSigs = roundSigs
        messagesForLLM = [...messagesForLLM, ...toolMessages, ...imageMessages]
        parser.reset()
        accumulatedRaw = ''
        roundResult = await runSingleStreamRound(messagesForLLM)
        if (isStale()) return
      }

      for (const seg of parser.flush()) emitParsedSegment(seg)

      if (segmentCount === 0) {
        const fallbackText = extractAssistantDisplayText(accumulatedRaw.trim()) || accumulatedReasoning.trim()
        if (fallbackText) {
          emitParsedSegment({ text: fallbackText })
        }
      }

      let persistedAssistantMsg: ChatMessage | undefined
      const cleanFinalText = displayTextThisTurn.trim()
      if (cleanFinalText) {
        const assistantTs = Date.now()
        const rawPerf = accumulatedRaw.trim() || undefined
        const savedIds = saveChatMessages(roleId, [
          {
            role: 'assistant',
            content: cleanFinalText,
            ...(rawPerf ? { rawPerformance: rawPerf } : {}),
            ...(primaryEmotion ? { emotion: primaryEmotion } : {}),
            ts: assistantTs,
            clientId: assistantClientId,
          },
        ])
        const row =
          typeof savedIds[0] === 'number' ? getMessageRowById(roleId, savedIds[0], 'direct') : null
        persistedAssistantMsg = row
          ? messageRowToChatMessage(roleId, row)
          : {
              role: 'assistant',
              content: cleanFinalText,
              ...(rawPerf ? { rawPerformance: rawPerf } : {}),
              ...(primaryEmotion ? { emotion: primaryEmotion } : {}),
              dbId: savedIds[0],
              ts: assistantTs,
              clientId: assistantClientId,
            }

        const memoryEntries: Array<{ role: 'user' | 'assistant'; text: string; at: number }> = []
        if (!input.systemPrompt && trimmed) {
          memoryEntries.push({ role: 'user', text: trimmed, at: persistedUserMsg?.ts ?? turnStartedAt })
        }
        memoryEntries.push({ role: 'assistant', text: cleanFinalText, at: assistantTs })
        recordRoleDialogueForMemory(roleId, memoryEntries)
      }

      broadcastSessionEvent({
        type: 'turn_done',
        roleId,
        turnId,
        ok: cleanFinalText.length > 0,
        ...(cleanFinalText.length === 0 ? { error: '模型本轮未返回可展示的台词内容' } : {}),
        displayText: cleanFinalText,
        ...(persistedAssistantMsg ? { message: persistedAssistantMsg } : {}),
      })
    } catch (err) {
      if (isStale() || isAbortError(err)) {
        broadcastSessionEvent({ type: 'turn_aborted', roleId, turnId })
        return
      }
      const message = getErrorMessage(err)
      logBus.error('session', `角色会话轮次失败 (${roleId}): ${message}`)
      broadcastSessionEvent({
        type: 'turn_done',
        roleId,
        turnId,
        ok: false,
        error: message,
      })
    } finally {
      if (slot.abortController === controller) {
        slot.abortController = null
      }
    }
  })()

  return { turnId }
}

export async function commitDirectRoleTurn(input: {
  roleId: string
  userText?: string
  assistantRaw: string
}): Promise<{ assistantClientId: string }> {
  const { roleId } = input
  const parsed = parsePerformance(input.assistantRaw)
  const cleanAssistant =
    parsed.segments.map((s) => s.text).join('').trim() ||
    extractAssistantDisplayText(input.assistantRaw).trim()
  const primaryEmotion = parsed.segments.find((s) => s.emotion)?.emotion
  const assistantClientId = `a:direct:${randomUUID()}`
  if (!cleanAssistant) return { assistantClientId }

  await memoryDbReady()
  const now = Date.now()
  const memoryEntries: Array<{ role: 'user' | 'assistant'; text: string; at: number }> = []

  const cleanUser = input.userText?.trim() ?? ''
  if (cleanUser) {
    const userClientId = `u:direct:${randomUUID()}`
    const userIds = saveChatMessages(roleId, [
      { role: 'user', content: cleanUser, ts: now - 1, clientId: userClientId },
    ])
    broadcastSessionEvent({
      type: 'message_committed',
      roleId,
      message: {
        role: 'user',
        content: cleanUser,
        dbId: userIds[0],
        ts: now - 1,
        clientId: userClientId,
      },
    })
    memoryEntries.push({ role: 'user', text: cleanUser, at: now - 1 })
  }

  const rawPerf = input.assistantRaw.trim() || undefined
  const asstIds = saveChatMessages(roleId, [
    {
      role: 'assistant',
      content: cleanAssistant,
      ...(rawPerf ? { rawPerformance: rawPerf } : {}),
      ...(primaryEmotion ? { emotion: primaryEmotion } : {}),
      ts: now,
      clientId: assistantClientId,
    },
  ])
  const assistantMsg: ChatMessage = {
    role: 'assistant',
    content: cleanAssistant,
    ...(rawPerf ? { rawPerformance: rawPerf } : {}),
    ...(primaryEmotion ? { emotion: primaryEmotion } : {}),
    dbId: asstIds[0],
    ts: now,
    clientId: assistantClientId,
  }
  memoryEntries.push({ role: 'assistant', text: cleanAssistant, at: now })
  recordRoleDialogueForMemory(roleId, memoryEntries)
  broadcastSessionEvent({
    type: 'turn_done',
    roleId,
    turnId: assistantClientId,
    ok: true,
    displayText: cleanAssistant,
    message: assistantMsg,
  })
  return { assistantClientId }
}
