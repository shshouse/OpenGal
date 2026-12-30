export interface UserInputMessage {
  text: string
  images?: string[]
  clientId?: string
  source?: 'user' | 'option' | 'voice' | 'plugin' | 'live' | 'system'
  // 仅注入 LLM 上下文、不落聊天历史的系统提示（如唤醒问候）
  systemPrompt?: string
}

export interface LLMDialogMessage {
  segmentId?: string
  roleId?: string
  assistantClientId?: string
  language?: string
  name: string
  text: string
  assetId?: string | number
  emotion?: string
  motion?: string
  effect?: string
  translate?: string
  turnStartedAt?: number
}

export interface TTSOutputMessage {
  segmentId?: string
  roleId?: string
  audioUrl: string
  name: string
  text: string
  assetId?: string | number
  emotion?: string
  motion?: string
  effect?: string
  isSystem?: boolean
  isFinalSegment?: boolean
  minDisplaySeconds?: number
  turnStartedAt?: number
}

export interface ReasoningMessage {
  delta: string
  accumulated: string
}

export interface LLMTurnDoneMessage {
  ok: boolean
  error?: string
  displayText?: string
  assistantClientId?: string
}

export interface RoleSessionSendInput {
  roleId: string
  text: string
  images?: string[]
  systemPrompt?: string
  clientId?: string
}

export interface RoleSessionToolRecord {
  id: string
  name: string
  args: Record<string, unknown>
  ok: boolean
  result: string
  durationMs: number
  timestamp: number
}

export type RoleSessionEvent =
  | { type: 'turn_start'; roleId: string; turnId: string; turnStartedAt: number }
  | {
      type: 'message_committed'
      roleId: string
      message: import('../llm').ChatMessage
    }
  | {
      type: 'history_compacted'
      roleId: string
      archivedCount: number
    }
  | {
      type: 'reasoning'
      roleId: string
      turnId: string
      delta: string
      accumulated: string
    }
  | {
      type: 'segment'
      roleId: string
      turnId: string
      segmentId: string
      name: string
      language?: string
      text: string
      emotion?: string
      motion?: string
      turnStartedAt: number
      assistantClientId: string
    }
  | {
      type: 'tool_call'
      roleId: string
      turnId: string
      record: RoleSessionToolRecord
    }
  | {
      type: 'usage'
      roleId: string
      turnId: string
      usage: import('../llm').LLMUsage
      rawEstimateTokens: number
    }
  | {
      type: 'voice_saved'
      roleId: string
      dbId?: number
      clientId?: string
      voiceUrl: string
      voiceRelPath: string
      voiceDurationMs?: number
    }
  | {
      type: 'turn_done'
      roleId: string
      turnId: string
      ok: boolean
      error?: string
      displayText?: string
      message?: import('../llm').ChatMessage
    }
  | { type: 'turn_aborted'; roleId: string; turnId?: string }
