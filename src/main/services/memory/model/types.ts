export interface MemoryDbLogger {
  info(source: string, message: string): void
  warn(source: string, message: string): void
  error(source: string, message: string): void
}

export interface MessageRow {
  id?: number
  role_id: string
  room_id?: string
  role: string
  speaker_id?: string | null
  speaker_name?: string | null
  content: string
  attachments_json?: string | null
  raw_performance?: string | null
  emotion?: string | null
  voice_rel_path?: string | null
  voice_duration_ms?: number | null
  ts: number
  archived: number
  kind?: string
  client_id?: string | null
  translation?: string | null
  translation_lang?: string | null
}

export interface MemoryRow {
  id: string
  role_id: string
  kind: string
  text: string
  subject?: string | null
  attribute?: string | null
  object?: string | null
  polarity?: number | null
  entity?: string
  confidence?: number
  source?: string
  state: string
  importance: number
  happened_at: number | null
  created_at: number
  confirmed_at?: number | null
  source_from: number | null
  source_to: number | null
  supersedes: string | null
  pinned: number
  reinforce?: number
  embedding: string | null
  valid_from?: string | null
  invalid_at?: string | null
  due_at?: string | null
  frozen_at?: string | null
  evidence?: string | null
}

export interface FactRow {
  id: string
  role_id: string
  text: string
  entity: string
  subject: string | null
  attribute: string | null
  importance: number
  confidence: number
  source: string
  created_at: string
  last_confirmed_at: string
  status: string
  evidence_reinforce: number
  evidence_negate: number
  protected_: number
  valid_until: string | null
  frozen_at: string | null
  embedding: string | null
  source_evidence: string | null
  valid_from?: string | null
  invalid_at?: string | null
  superseded_by?: string | null
  object?: string | null
  polarity?: number | null
}

export interface StoryRow {
  id: string
  role_id: string
  kind: string
  text: string
  occurred_at: string
  due_at: string | null
  fulfilled: number
  importance: number
  status: string
  created_at: string
  source_evidence: string | null
}

export interface MessageSearchOptions {
  fromTs?: number
  toTs?: number
  limit?: number
  radius?: number
  roomId?: string
}


export interface SummaryRow {
  id?: number
  room_id?: string
  from_msg_id?: number | null
  to_msg_id?: number | null
  start_ts: number
  end_ts: number
  text: string
  message_count: number
}
