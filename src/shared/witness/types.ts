export type WitnessEventKind = 'choice' | 'event' | 'media' | 'work' | 'chat' | 'idle'

export interface WitnessDisplayInfo {
  id: string
  sourceId: string
  label: string
  width: number
  height: number
  isPrimary: boolean
}

export interface WitnessStatus {
  active: boolean
  enabled: boolean
  reason?: 'disabled' | 'no-running-role' | 'no-vision-model' | 'paused-errors' | 'paused-user'
  currentActivity?: string
  startedAt?: number
}

export interface WitnessRoleFramesUsage {
  roleId: string
  roleName: string
  fileCount: number
  bytes: number
}

export interface WitnessFrameMeta {
  n: number
  ts: number
  app: string
  title: string
  unchangedCount: number
}

export interface WitnessJudgeEvent {
  frames: number[]
  kind: WitnessEventKind
  importance: number
  text: string
}

export interface WitnessJudgeResult {
  present: boolean
  activity: string
  events: WitnessJudgeEvent[]
  keep: number[]
  summary: string
}

export interface WitnessSessionState {
  activity: string
  startTs: number
  lastPresentTs: number
  summaries: string[]
}

export interface WitnessClosedSession {
  activity: string
  startTs: number
  endTs: number
  summaries: string[]
}
