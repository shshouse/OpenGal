import type { PermissionsConfig } from './permissions'

export type {
  PermissionsConfig,
  RolePermissionFlags,
  RolePermissionKey,
} from './permissions'

export type LLMProvider = 'openai'

export interface LLMConfig {
  provider?: LLMProvider
  baseURL: string
  apiKey: string
  modelName: string
  temperature?: number
  maxTokens?: number
  contextWindow?: number
  multimodal?: boolean
  multimodalSource?: 'auto' | 'manual'
  visionCheckedFor?: string
  thinking?: boolean
  thinkingBudget?: number
}

export interface LLMPreset extends LLMConfig {
  id: string
  label: string
}

export type TTSLanguage =
  | 'auto'
  | 'auto_yue'
  | 'zh'
  | 'en'
  | 'ja'
  | 'yue'
  | 'ko'
  | 'all_zh'
  | 'all_ja'
  | 'all_yue'
  | 'all_ko'

export interface TTSConfig {
  enabled: boolean
  provider: 'gpt-sovits' | 'genie' | 'openai-tts'
  baseURL: string
  gptModelRelPath: string
  sovitsModelRelPath: string
  characterName: string
  onnxModelDir: string
  referenceAudioRelPath: string
  referenceText: string
  referenceLanguage: TTSLanguage
  outputLanguage: TTSLanguage
  speedFactor: number
  textSplitMethod: string
  cloudApiKey?: string
  cloudModel?: string
  cloudVoice?: string
}

export interface ASRConfig {
  enabled: boolean
  engine: 'sherpa'
  mode: 'offline' | 'streaming'
  modelPath: string
  language: 'auto' | 'zh' | 'en' | 'ja' | 'ko' | 'yue'
  sampleRate: number
  autoSend: boolean
  deviceId: string
  hotwords: string[]
  vadSilenceMs: number
  directorEnabled: boolean
  /** agent=围绕用户响应；life=自主观察与行动 */
  directorMode: 'agent' | 'life'
  /** 导演直接给出台词，跳过主管线再生成一次 */
  directorDirectSpeech: boolean
  directorScreenContext: boolean
  directorCooldownSec: number
  /** 允许导演在用户长时间不说话时主动开口 */
  directorInitiativeEnabled: boolean
  /** 每小时最多主动开口次数；<= 0 表示不限 */
  directorInitiativePerHour: number
  /** 用户静默多少分钟后才允许主动开口 */
  directorIdleMinutes: number
}

export interface Live2DModelConfig {
  modelPath: string
  modelUrl: string
  folderPath: string
  modelJsonFile: string
  canvasYRatio: number
  scale: number
  xRatio: number
  paramMapping: {
    angleX: string | null
    angleY: string | null
    angleZ: string | null
    bodyAngleX: string | null
    eyeBallX: string | null
    eyeBallY: string | null
    mouthOpenY?: string | null
    mouthForm?: string | null
  }
}

export interface MemoryConfig {
  injectCharCap: number
  batchTurns: number
  idleMinutes: number
  fallbackHours: number
  /** full=全部陈述；hybrid=强相关才陈述，其余只给可查主题 */
  briefMode?: 'full' | 'hybrid'
}

export interface ToolsConfig {
  webSearch: {
    provider: 'local' | 'bing' | 'tavily'
    tavilyKey: string
  }
  fileSearchDirs: string[]
}

export interface GameModeConfig {
  enabled: boolean
  games: string[]
}

export interface ScreenConfig {
  /** 截图时排除相伴窗口自身，避免角色不认识屏幕上的自己；关掉后 OBS 才能录到相伴窗口 */
  excludeSelf: boolean
  /** 让角色能看到屏幕变没变，并自己决定要不要细看。关闭时不采集任何画面 */
  watch: boolean
}

export interface WitnessConfig {
  enabled: boolean
  paused?: boolean
  captureIntervalSec: number
  judgeIntervalSec: number
  /** 为空表示默认只看主屏 */
  displayIds: string[]
  excludeKeywords: string[]
  sessionGapMin: number
}

export const DEFAULT_WITNESS_CONFIG: WitnessConfig = {
  enabled: false,
  paused: false,
  captureIntervalSec: 5,
  judgeIntervalSec: 120,
  displayIds: [],
  excludeKeywords: ['密码', 'password', 'KeePass', '1Password', 'Bitwarden', '银行', '网银', '支付宝'],
  sessionGapMin: 10,
}

export function normalizeWitnessConfig(raw?: Partial<WitnessConfig> | null): WitnessConfig {
  const clampInt = (val: unknown, fallback: number, min: number, max: number): number => {
    const n = typeof val === 'number' ? val : Number(val)
    if (!Number.isFinite(n)) return fallback
    return Math.min(max, Math.max(min, Math.round(n)))
  }
  const cleanList = (val: unknown, fallback: readonly string[]): string[] => {
    if (!Array.isArray(val)) return [...fallback]
    return [...new Set(val.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean))]
  }
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_WITNESS_CONFIG.enabled,
    paused: raw?.paused === true,
    captureIntervalSec: clampInt(raw?.captureIntervalSec, DEFAULT_WITNESS_CONFIG.captureIntervalSec, 3, 60),
    judgeIntervalSec: clampInt(raw?.judgeIntervalSec, DEFAULT_WITNESS_CONFIG.judgeIntervalSec, 60, 600),
    displayIds: cleanList(raw?.displayIds, DEFAULT_WITNESS_CONFIG.displayIds),
    excludeKeywords: cleanList(raw?.excludeKeywords, DEFAULT_WITNESS_CONFIG.excludeKeywords),
    sessionGapMin: clampInt(raw?.sessionGapMin, DEFAULT_WITNESS_CONFIG.sessionGapMin, 3, 60),
  }
}

export interface StartupConfig {
  greetingEnabled: boolean
}

export interface AppConfig {
  subtitles?: { mode: 'off' | 'translated' | 'bilingual'; targetLanguage: string }
  systemLocale?: string
  uiLanguage: 'zh' | 'en' | 'ja'
  theme: 'light' | 'dark' | 'system'
  llm: LLMConfig
  llmPresets?: LLMPreset[]
  // 副手模型（判断层）引用的 preset id；空/失效时回退 llm
  llmSubPresetId?: string
  tts: TTSConfig
  asr: ASRConfig
  model: Live2DModelConfig | null
  activeRoleId: string | null
  /** 每个角色独立的运行状态；未列出的角色默认沉睡 */
  runningRoles: Record<string, boolean>
  showLive2D: boolean
  memory: MemoryConfig
  tools: ToolsConfig
  gameMode: GameModeConfig
  startup: StartupConfig
  screen: ScreenConfig
  witness: WitnessConfig
  permissions: PermissionsConfig
}
