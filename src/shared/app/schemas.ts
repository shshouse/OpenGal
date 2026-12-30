import { z } from 'zod'
import type { AppConfig } from './config'
import type { ChatMessage, LLMRequest } from '../llm'
import type { MemoryApplyPayload, MemoryCandidateFact, MemoryCandidateStory } from '../memory'

/** 各 IPC 通道的入参 schema。跨进程边界的数据一律视为不可信，主进程收到先过这里。 */

export const roleIdSchema = z.string().min(1, 'roleId 不能为空')

const roleColorSchema = z.union([
  z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, '颜色应为 #RGB 或 #RRGGBB'),
  z.literal(''),
])

export const roleModeSchema = z.enum(['agent', 'life'])

export const roleExampleTurnSchema = z.object({
  user: z.string().min(1).max(2_000),
  assistant: z.string().min(1).max(4_000),
})

export const roleAvatarSchema = z.object({
  x: z.number().finite().min(0).max(1),
  y: z.number().finite().min(0).max(1),
  radius: z.number().finite().gt(0).max(0.5),
}).strict()

const layeredSpritePatchSchema = z.union([
  z.string().min(1).max(512),
  z
    .object({
      patch: z.string().min(1).max(512),
      x: z.number().finite().optional(),
      y: z.number().finite().optional(),
      width: z.number().finite().positive().optional(),
      height: z.number().finite().positive().optional(),
    })
    .strict(),
])

const roleLayeredSpriteSchema = z
  .object({
    base: z.string().min(1).max(512),
    width: z.number().finite().positive().optional(),
    height: z.number().finite().positive().optional(),
    scale: z.number().finite().positive().optional(),
    expressions: z.record(z.string(), layeredSpritePatchSchema).optional(),
    talkPatch: layeredSpritePatchSchema.optional(),
    blinkPatch: layeredSpritePatchSchema.optional(),
  })
  .strict()

const roleVoiceEmotionSampleSchema = z
  .object({
    referenceAudio: z.string().max(512).optional(),
    referenceText: z.string().max(1_000).optional(),
    referenceLanguage: z.string().max(32).optional(),
    cloudVoice: z.string().max(128).optional(),
    cloudStyle: z.string().max(256).optional(),
  })
  .strict()

const roleVoiceEditableSchema = z
  .object({
    engine: z.string().max(64).optional(),
    modelFormat: z.string().max(64).optional(),
    configRef: z.string().max(512).optional(),
    characterName: z.string().max(128).optional(),
    onnxModelDir: z.string().max(512).optional(),
    referenceAudio: z.string().max(512).optional(),
    referenceText: z.string().max(1_000).optional(),
    referenceLanguage: z.string().max(32).optional(),
    outputLanguage: z.string().max(32).optional(),
    cloudVoice: z.string().max(128).optional(),
    emotions: z.record(z.string(), roleVoiceEmotionSampleSchema).optional(),
  })
  .strict()

export const roleCardEditableSchema = z
  .object({
    displayName: z.string().max(64).optional(),
    color: roleColorSchema.optional(),
    language: z.string().max(64).optional(),
    mode: roleModeSchema.optional(),
    greeting: z.string().max(2_000).optional(),
    examples: z.array(roleExampleTurnSchema).max(40).optional(),
    activeOutfitId: z.string().max(64).optional(),
    avatar: roleAvatarSchema.nullable().optional(),
    transform: z.object({ scale: z.number().finite().min(0.2).max(5), xRatio: z.number().finite().min(0).max(1), yRatio: z.number().finite().min(0).max(1) }).strict().optional(),
    performanceMode: z.enum(['none', 'sprite', 'layered-sprite', 'live2d', 'spine', 'auto']).optional(),
    layeredSprite: roleLayeredSpriteSchema.nullable().optional(),
    voice: roleVoiceEditableSchema.nullable().optional(),
    persona: z
      .object({
        description: z.string().min(1).max(20_000),
        personality: z.string().min(1).max(20_000),
        scenario: z.string().max(20_000).optional(),
        rules: z.string().max(20_000).optional(),
        userIdentity: z.string().max(2_000).optional(),
        userTerm: z.string().max(200).optional(),
      })
      .strict(),
  })
  .strict()

export const createBlankRoleSchema = z
  .object({
    name: z.string().min(1).max(64),
    displayName: z.string().max(64).optional(),
    color: roleColorSchema.optional(),
    language: z.string().max(64).optional(),
    mode: roleModeSchema.optional(),
    greeting: z.string().max(2_000).optional(),
    persona: z
      .object({
        description: z.string().min(1).max(20_000),
        personality: z.string().min(1).max(20_000),
        scenario: z.string().max(20_000).optional(),
        rules: z.string().max(20_000).optional(),
        userIdentity: z.string().max(2_000).optional(),
        userTerm: z.string().max(200).optional(),
      })
      .strict(),
  })
  .strict()

export const chatRoleSchema = z.enum(['system', 'user', 'assistant', 'tool'])

const contentPartSchema = z
  .object({
    type: z.string(),
    text: z.string().optional(),
    image_url: z.object({ url: z.string() }).optional(),
  })
  .passthrough()

export const chatMessageSchema = z.object({
  role: chatRoleSchema,
  content: z.union([z.string(), z.array(contentPartSchema)]),
  tool_calls: z
    .array(
      z.object({
        id: z.string(),
        type: z.literal('function'),
        function: z.object({ name: z.string(), arguments: z.string() }),
      }),
    )
    .optional(),
  tool_call_id: z.string().optional(),
  name: z.string().optional(),
  dbId: z.number().optional(),
  roomId: z.string().max(128).optional(),
  speakerId: z.string().max(128).optional(),
  speakerName: z.string().max(128).optional(),
  emotion: z.string().max(64).optional(),
  rawPerformance: z.string().max(40_000).optional(),
  voiceUrl: z.string().max(2_048).optional(),
  voiceRelPath: z.string().max(512).optional(),
  voiceDurationMs: z.number().int().nonnegative().optional(),
  ts: z.number().optional(),
  clientId: z.string().max(128).optional(),
  translation: z.string().max(20_000).optional(),
  translationLang: z.string().max(32).optional(),
  contextTag: z.enum(['summary', 'env', 'intent', 'state']).optional(),
})

export const memoryEntitySchema = z.enum(['user', 'character', 'relationship'])

export const memoryCandidateFactSchema = z
  .object({
    text: z.string().min(1),
    entity: memoryEntitySchema,
    subject: z.string().nullable().optional(),
    attribute: z.string().nullable().optional(),
    object: z.string().nullable().optional(),
    polarity: z.boolean().optional(),
    attributed_to: z.enum(['user', 'character', 'inferred']).optional(),
    importance: z.number(),
    confidence: z.number(),
    reason: z.string(),
    valid_until: z.string().nullable().optional(),
    frozen: z.boolean().optional(),
  })
  .passthrough()

export const memoryCandidateStorySchema = z
  .object({
    kind: z.enum(['event', 'promise', 'milestone', 'joke']),
    text: z.string().min(1),
    importance: z.number(),
    reason: z.string(),
    due_at: z.string().nullable().optional(),
  })
  .passthrough()

export const memoryApplyPayloadSchema = z.object({
  facts: z.array(memoryCandidateFactSchema),
  stories: z.array(memoryCandidateStorySchema),
  evidence: z.object({ fromTs: z.number(), toTs: z.number(), roomId: z.string().optional() }).optional(),
})

export const summarySchema = z.object({
  room_id: z.string().max(128).optional(),
  from_msg_id: z.number().int().nullable().optional(),
  to_msg_id: z.number().int().nullable().optional(),
  start_ts: z.number(),
  end_ts: z.number(),
  text: z.string().min(1),
  message_count: z.number().int().min(0),
})

/** config.set 的部分更新：校验顶层字段与类型，深层结构交给默认值合并逻辑。 */
export const configPatchSchema = z
  .object({
    subtitles: z
      .object({
        mode: z.enum(['off', 'translated', 'bilingual']),
        targetLanguage: z.string(),
      })
      .optional(),
    systemLocale: z.string().optional(),
    uiLanguage: z.enum(['zh', 'en', 'ja']).optional(),
    theme: z.enum(['light', 'dark', 'system']).optional(),
    llm: z.record(z.string(), z.unknown()).optional(),
    llmPresets: z.array(z.record(z.string(), z.unknown())).optional(),
    llmSubPresetId: z.string().optional(),
    tts: z.record(z.string(), z.unknown()).optional(),
    asr: z.record(z.string(), z.unknown()).optional(),
    model: z.record(z.string(), z.unknown()).nullable().optional(),
    activeRoleId: z.string().nullable().optional(),
    runningRoles: z.record(z.string(), z.boolean()).optional(),
    showLive2D: z.boolean().optional(),
    memory: z.record(z.string(), z.unknown()).optional(),
    tools: z.record(z.string(), z.unknown()).optional(),
    gameMode: z.record(z.string(), z.unknown()).optional(),
    startup: z.record(z.string(), z.unknown()).optional(),
    screen: z.record(z.string(), z.unknown()).optional(),
    witness: z.record(z.string(), z.unknown()).optional(),
    permissions: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()

export const llmRequestSchema = z.object({
  messages: z.array(chatMessageSchema),
  overrides: z
    .object({
      provider: z.string().optional(),
      baseURL: z.string().optional(),
      apiKey: z.string().optional(),
      modelName: z.string().optional(),
      temperature: z.number().optional(),
      maxTokens: z.number().optional(),
      contextWindow: z.number().optional(),
      multimodal: z.boolean().optional(),
      multimodalSource: z.enum(['auto', 'manual']).optional(),
      visionCheckedFor: z.string().optional(),
    })
    .passthrough()
    .optional(),
  slot: z.enum(['main', 'sub']).optional(),
  tools: z
    .array(
      z.object({
        type: z.literal('function'),
        function: z.object({
          name: z.string(),
          description: z.string(),
          parameters: z.record(z.string(), z.unknown()),
        }),
      }),
    )
    .optional(),
  toolChoice: z.unknown().optional(),
})

// 边界 schema 与领域类型必须同进同退：键不一致时类型检查失败，避免 IPC 静默丢字段或拒绝保存
type KeyDiff<A, B> = Exclude<keyof A, keyof B> | Exclude<keyof B, keyof A>
type KeyContract<A, B> = [KeyDiff<A, B>] extends [never] ? true : { keysOutOfSync: KeyDiff<A, B> }

const _boundarySchemaContract: [
  KeyContract<AppConfig, typeof configPatchSchema.shape>,
  KeyContract<ChatMessage, typeof chatMessageSchema.shape>,
  KeyContract<LLMRequest, typeof llmRequestSchema.shape>,
  KeyContract<MemoryApplyPayload, typeof memoryApplyPayloadSchema.shape>,
  KeyContract<MemoryCandidateFact, typeof memoryCandidateFactSchema.shape>,
  KeyContract<MemoryCandidateStory, typeof memoryCandidateStorySchema.shape>,
] = [true, true, true, true, true, true]
