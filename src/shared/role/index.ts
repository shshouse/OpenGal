import type { LLMConfig, Live2DModelConfig } from '../app/config'
import type { RoleExampleTurn, RoleMode, RoleSummaryMeta } from './types'
import type { RoleAvatarRegion } from './avatar'

export type { RoleAvatarRegion } from './avatar'

export type { RoleExampleTurn, RoleMode, RoleSummaryMeta }

export interface RoleDescribe {
  summary?: string
  tags?: string[]
}

export const STANDARD_EMOTIONS = [
  'neutral',
  'happy',
  'sad',
  'angry',
  'surprised',
  'shy',
  'proud',
  'thinking',
  'sleepy',
  'relaxed',
  'excited',
  'worried',
] as const

export type EmotionTag = (typeof STANDARD_EMOTIONS)[number]

export type WindowMode = 'mate' | 'theater'

export type PerformanceMode = 'none' | 'sprite' | 'layered-sprite' | 'live2d' | 'spine' | 'auto'

export interface RoleLive2DConfig {
  modelPath: string
  canvasYRatio?: number
  scale?: number
  xRatio?: number
  paramMapping?: Live2DModelConfig['paramMapping']
}

export interface RoleSpriteConfig {
  spriteDir: string
  defaultSprite: string
  scale?: number
}

export interface SpriteFrames {
  idle: string
  blink?: string
  talk?: string
  blinkTalk?: string
  happy?: string
  sad?: string
  emotions?: Record<string, string>
}

export interface LayeredSpritePatch {
  patch: string
  x?: number
  y?: number
  width?: number
  height?: number
}

export interface RoleLayeredSpriteConfig {
  base: string
  width?: number
  height?: number
  scale?: number
  expressions?: Record<string, string | LayeredSpritePatch>
  talkPatch?: string | LayeredSpritePatch
  blinkPatch?: string | LayeredSpritePatch
}

export interface ResolvedLayeredPatch {
  url: string
  x: number
  y: number
  width?: number
  height?: number
}

export interface LayeredSpriteFrames {
  baseUrl: string
  width?: number
  height?: number
  scale?: number
  expressions: Record<string, ResolvedLayeredPatch>
  talk?: ResolvedLayeredPatch
  blink?: ResolvedLayeredPatch
}

export interface RoleVoiceEmotionSample {
  referenceAudio?: string
  referenceText?: string
  referenceLanguage?: string
  cloudVoice?: string
  cloudStyle?: string
}

export interface RoleVoiceConfig {
  engine?: string
  modelFormat?: string
  configRef?: string
  characterName?: string
  onnxModelDir?: string
  referenceAudio?: string
  referenceText?: string
  referenceLanguage?: string
  outputLanguage?: string
  cloudVoice?: string
  emotions?: Record<string, RoleVoiceEmotionSample>
}

export interface RoleASRConfig {
  enabled?: boolean
  language?: 'zh' | 'ja' | 'en'
}

export type OutfitMode = 'sprite' | 'layered-sprite' | 'spine' | 'live2d'

export interface RoleSpineConfig {
  skelPath: string
  atlasPath: string
  scale?: number
  xRatio?: number
  yRatio?: number
}

export interface RoleOutfit {
  id: string
  name: string
  mode: OutfitMode
  sprite?: RoleSpriteConfig
  layeredSprite?: RoleLayeredSpriteConfig
  spine?: RoleSpineConfig
  live2d?: RoleLive2DConfig
}

export interface RoleOutfitEntry extends RoleOutfit {
  spriteFrames?: SpriteFrames
  layeredSpriteFrames?: LayeredSpriteFrames
  spineSkelUrl?: string
  spineAtlasUrl?: string
}

export interface RoleOutfitChange {
  roleId: string
  outfitId: string
}

export interface RolePerformanceConfig {
  mode: PerformanceMode
  preferred?: ('live2d' | 'sprite' | 'layered-sprite' | 'spine')[]
  avatarFile?: string
  live2d?: RoleLive2DConfig
  sprite?: RoleSpriteConfig
  layeredSprite?: RoleLayeredSpriteConfig
  spine?: RoleSpineConfig
  outfits?: RoleOutfit[]
  defaultOutfit?: string
  avatar?: RoleAvatarRegion
  transform?: {
    scale: number
    xRatio: number
    yRatio: number
  }
}

export interface RoleResources {
  expressions?: string[]
  motions?: string[]
  motionLabels?: Record<string, string>
}

export interface RoleStaticCapabilities {
  expressions: string[]
  motions: string[]
  motionLabels: Record<string, string>
  voiceEmotions: string[]
}

export interface RoleSeedMemory {
  kind?: 'fact' | 'episode'
  entity?: 'user' | 'character' | 'relationship'
  text: string
  importance?: number
}

export interface RolePersona {
  userIdentity?: string
  userTerm?: string
  description: string
  personality: string
  scenario?: string
  rules?: string
}

export interface RoleCard {
  id: string
  name: string
  displayName?: string
  color?: string
  language?: string
  mode?: RoleMode
  windowMode: WindowMode
  greeting?: string
  examples?: RoleExampleTurn[]
  describe?: RoleDescribe
  activeOutfitId?: string
  performance: RolePerformanceConfig
  resources?: RoleResources
  seedMemories?: RoleSeedMemory[]
  voice?: RoleVoiceConfig
  asr?: RoleASRConfig
  llm?: Partial<LLMConfig>
  persona: RolePersona
}

export interface RoleCardEntry extends RoleCard {
  rootPath: string
  folderName: string
  builtin?: boolean
  templateId?: string
  summary?: RoleSummaryMeta
  avatarFileUrl?: string
  spriteFrames?: SpriteFrames
  layeredSpriteFrames?: LayeredSpriteFrames
  spineSkelUrl?: string
  spineAtlasUrl?: string
  outfitEntries?: RoleOutfitEntry[]
  staticCapabilities?: RoleStaticCapabilities
}

export interface RoleOwnedAssetEntry {
  relPath: string
  url: string
}

export interface RoleCardEditableFields {
  displayName?: string
  color?: string
  language?: string
  mode?: RoleMode
  greeting?: string
  examples?: RoleExampleTurn[]
  activeOutfitId?: string
  avatar?: RoleAvatarRegion | null
  transform?: { scale: number; xRatio: number; yRatio: number }
  performanceMode?: PerformanceMode
  layeredSprite?: RoleLayeredSpriteConfig | null
  voice?: RoleVoiceConfig | null
  persona: RolePersona
}

export interface RoleCardSaveResult {
  card: RoleCard
  warnings: string[]
}
