import { create } from 'zustand'
import { assistantTextMatches } from './messageText'
import type { ChatMessage, LLMDialogueItem, MessageContentPart } from '@shared/types'
import type { ToolCallRecord } from '@/features/chat/toolCallsStore'

export interface StreamingSegment {
  item: LLMDialogueItem
}

export interface PersistedAssistantMessage extends ChatMessage {
  toolCalls?: ToolCallRecord[]
}

export interface PersistedUserMessage extends ChatMessage {
  userText: string
  images?: string[]
}

interface ChatSession {
  messages: (PersistedAssistantMessage | PersistedUserMessage)[]
}

interface ChatState {
  sessionId: string | null
  sessions: Record<string, ChatSession>
  hydratedIds: Record<string, true>
  messages: (PersistedAssistantMessage | PersistedUserMessage)[]
  isSending: boolean
  error: string | null
  persistError: string | null
  streamingSegments: StreamingSegment[]
  replaceError: (error: string | null) => void
  setSending: (sending: boolean) => void
  appendStreamingSegment: (segment: StreamingSegment) => void
  archiveFront: (count: number, offset?: number) => Promise<void>
  dropFront: (count: number, offset?: number) => void
  clear: () => void
  switchSession: (roleId: string | null) => void
  ensureHydrated: (roleId: string) => Promise<void>
  reloadSession: (roleId: string) => Promise<void>
  beginRemoteTurn: (roleId: string) => void
  upsertCommittedMessage: (roleId: string, message: ChatMessage, toolCalls?: ToolCallRecord[]) => void
  finishRemoteTurn: (
    roleId: string,
    finalMessage?: ChatMessage,
    errorText?: string | null,
    toolCalls?: ToolCallRecord[],
  ) => void
  applySavedVoice: (
    roleId: string,
    match: { dbId?: number; clientId?: string },
    voiceUrl: string,
    voiceRelPath: string,
    voiceDurationMs?: number,
  ) => void
  setMessageTranslation: (
    roleId: string,
    originalText: string,
    translation: string,
    translationLang: string,
  ) => void
}

export const useChatStore = create<ChatState>((set, get) => ({
  sessionId: null,
  sessions: {},
  hydratedIds: {},
  messages: [],
  isSending: false,
  error: null,
  persistError: null,
  streamingSegments: [],
  replaceError: (error) => set({ error }),
  setSending: (isSending) => set({ isSending }),
  appendStreamingSegment: (segment) =>
    set((state) => ({ streamingSegments: [...state.streamingSegments, segment] })),
  archiveFront: async (count, offset = 0) => {
    const { sessionId, messages } = get()
    if (!sessionId || count <= 0 || offset < 0 || offset + count > messages.length) return
    const slice = messages.slice(offset, offset + count)
    const fromId = (slice[0] as ChatMessage & { dbId?: number }).dbId
    const toId = (slice[slice.length - 1] as ChatMessage & { dbId?: number }).dbId
    if (typeof fromId !== 'number' || typeof toId !== 'number') {
      console.warn('[chatStore] 待归档消息缺少数据库 ID，取消归档')
      return
    }
    const res = await window.opengal.chatHistory
      .archiveRange(sessionId, fromId, toId)
      .catch((err: Error) => {
        console.warn(`[chatStore] 归档失败: ${err.message}`)
        return null
      })
    if (!res?.success) {
      console.warn(`[chatStore] 归档失败: ${res?.error ?? '未知错误'}`)
      return
    }
    set((state) => ({
      messages: [...state.messages.slice(0, offset), ...state.messages.slice(offset + count)],
    }))
  },
  clear: () => {
    const { sessionId } = get()
    set((state) => ({
      messages: [],
      ...(sessionId ? { sessions: { ...state.sessions, [sessionId]: { messages: [] } } } : {}),
      error: null,
      persistError: null,
      streamingSegments: [],
    }))
    if (sessionId) {
      void window.opengal?.chatHistory?.clear?.(sessionId)?.catch((err: Error) => {
        set({ persistError: `清空历史失败：${err.message}` })
      })
    }
  },
  dropFront: (count, offset = 0) => {
    const { messages } = get()
    if (count <= 0 || offset < 0 || offset + count > messages.length) return
    set((state) => ({
      messages: [...state.messages.slice(0, offset), ...state.messages.slice(offset + count)],
    }))
  },
  switchSession: (roleId) => {
    const { sessionId } = get()
    if (sessionId === roleId) return
    set((state) => {
      const sessions = { ...state.sessions }
      if (state.sessionId) {
        sessions[state.sessionId] = { messages: state.messages }
      }
      const restored = (roleId && sessions[roleId]) || { messages: [] }
      return {
        sessionId: roleId,
        sessions,
        messages: restored.messages,
        streamingSegments: [],
        isSending: false,
        error: null,
        persistError: null
      }
    })
  },
  ensureHydrated: async (roleId) => {
    if (get().hydratedIds[roleId]) return
    const res = await window.opengal.chatHistory.load(roleId).catch((err: Error) => {
      console.error('[chatStore] 历史加载失败:', err.message)
      return null
    })
    if (!res || !res.success) return
    const loaded = (Array.isArray(res.data) ? res.data : []) as (
      | PersistedAssistantMessage
      | PersistedUserMessage
    )[]
    set((state) => {
      const sessions = { ...state.sessions, [roleId]: { messages: loaded } }
      const hydratedIds = { ...state.hydratedIds, [roleId]: true as const }
      if (state.sessionId === roleId) {
        return { sessions, hydratedIds, messages: loaded }
      }
      return { sessions, hydratedIds }
    })
  },
  reloadSession: async (roleId) => {
    const res = await window.opengal.chatHistory?.load?.(roleId).catch(() => null)
    if (!res || !res.success) return
    const loaded = (Array.isArray(res.data) ? res.data : []) as (
      | PersistedAssistantMessage
      | PersistedUserMessage
    )[]
    set((state) => {
      const sessions = { ...state.sessions, [roleId]: { messages: loaded } }
      const hydratedIds = { ...state.hydratedIds, [roleId]: true as const }
      if (state.sessionId === roleId) {
        return { sessions, hydratedIds, messages: loaded }
      }
      return { sessions, hydratedIds }
    })
  },
  beginRemoteTurn: (roleId) => {
    set((state) => {
      if (state.sessionId !== roleId) return state
      return { isSending: true, error: null, streamingSegments: [] }
    })
  },
  upsertCommittedMessage: (roleId, message, toolCalls) => {
    const plainText =
      typeof message.content === 'string'
        ? message.content
        : message.content
            .filter((p) => p.type === 'text')
            .map((p) => p.text)
            .join('\n')
    const images = Array.isArray(message.content)
      ? message.content
          .filter((p): p is Extract<MessageContentPart, { type: 'image_url' }> => p.type === 'image_url')
          .map((p) => p.image_url.url)
      : undefined

    const wrapped: PersistedAssistantMessage | PersistedUserMessage =
      message.role === 'user'
        ? {
            ...message,
            userText: plainText,
            ...(images && images.length > 0 ? { images } : {}),
          }
        : {
            ...message,
            ...(toolCalls && toolCalls.length > 0 ? { toolCalls } : {}),
          }

    set((state) => {
      const curList =
        state.sessionId === roleId ? state.messages : (state.sessions[roleId]?.messages ?? [])
      const existingIdx = curList.findIndex(
        (m) =>
          (typeof message.dbId === 'number' && m.dbId === message.dbId) ||
          (Boolean(message.clientId) && m.clientId === message.clientId),
      )
      const nextList =
        existingIdx >= 0
          ? curList.map((m, i) => (i === existingIdx ? { ...m, ...wrapped } : m))
          : [...curList, wrapped]
      const sessions = { ...state.sessions, [roleId]: { messages: nextList } }
      if (state.sessionId === roleId) {
        return { sessions, messages: nextList }
      }
      return { sessions }
    })
  },
  finishRemoteTurn: (roleId, finalMessage, errorText, toolCalls) => {
    if (finalMessage) {
      get().upsertCommittedMessage(roleId, finalMessage, toolCalls)
    }
    set((state) => {
      if (state.sessionId !== roleId) return state
      return {
        isSending: false,
        streamingSegments: [],
        ...(errorText !== undefined ? { error: errorText } : {}),
      }
    })
  },
  applySavedVoice: (roleId, match, voiceUrl, voiceRelPath, voiceDurationMs) => {
    set((state) => {
      const curList =
        state.sessionId === roleId ? state.messages : (state.sessions[roleId]?.messages ?? [])
      let changed = false
      const nextList = curList.map((m) => {
        const hit =
          (typeof match.dbId === 'number' && m.dbId === match.dbId) ||
          (Boolean(match.clientId) && m.clientId === match.clientId)
        if (!hit) return m
        changed = true
        return {
          ...m,
          voiceUrl,
          voiceRelPath,
          ...(typeof voiceDurationMs === 'number' ? { voiceDurationMs } : {}),
        }
      })
      if (!changed) return state
      const sessions = { ...state.sessions, [roleId]: { messages: nextList } }
      if (state.sessionId === roleId) {
        return { sessions, messages: nextList }
      }
      return { sessions }
    })
  },
  setMessageTranslation: (roleId, originalText, translation, translationLang) => {
    const targetText = originalText.trim()
    const cleanTrans = translation.trim()
    if (!targetText || !cleanTrans) return

    const cur = get()
    const list = cur.sessionId === roleId ? cur.messages : (cur.sessions[roleId]?.messages ?? [])
    let idx = -1
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i]
      if (!m || m.role !== 'assistant') continue
      const txt = typeof m.content === 'string' ? m.content : ''
      if (assistantTextMatches(txt, targetText)) {
        idx = i
        break
      }
    }
    if (idx === -1) return
    const targetMsg = list[idx]
    if (!targetMsg) return

    const updatedMsg: PersistedAssistantMessage | PersistedUserMessage = {
      ...targetMsg,
      translation: cleanTrans,
      translationLang,
    }
    const nextList = list.map((item, i) => (i === idx ? updatedMsg : item))
    set((state) => {
      const sessions = { ...state.sessions, [roleId]: { messages: nextList } }
      if (state.sessionId === roleId) {
        return { sessions, messages: nextList }
      }
      return { sessions }
    })
    if (targetMsg.dbId || targetMsg.clientId) {
      void window.opengal.chatHistory
        ?.setTranslation?.(
          roleId,
          { dbId: targetMsg.dbId, clientId: targetMsg.clientId },
          cleanTrans,
          translationLang,
        )
        ?.catch(() => {})
    }
  }
}))
