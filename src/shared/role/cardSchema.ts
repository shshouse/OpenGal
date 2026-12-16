import type { LLMConfig } from '../app/config'
import type {
  LayeredSpritePatch,
  OutfitMode,
  PerformanceMode,
  RoleCard,
  RoleLayeredSpriteConfig,
  RoleLive2DConfig,
  RoleOutfit,
  RoleResources,
  RoleSeedMemory,
  RoleSpineConfig,
  RoleSpriteConfig,
  RoleVoiceConfig,
  RoleVoiceEmotionSample,
  WindowMode,
} from './index'

export const CARD_SCHEMA_VERSION = 1

const MAX_TEXT = 20_000
const MAX_NAME = 64

const CARD_LLM_KEYS = [
  'provider',
  'modelName',
  'temperature',
  'maxTokens',
  'contextWindow',
  'multimodal',
  'thinking',
  'thinkingBudget',
] as const

const FORBIDDEN_ASSET_EXT_RE = /\.(?:ckpt|pth|pt|pkl|pickle|exe|dll|bat|cmd|ps1|vbs|msi)$/i

export function sanitizeCardLlm(llm: Partial<LLMConfig> | undefined): Partial<LLMConfig> | undefined {
  if (!llm) return llm
  const safe: Record<string, unknown> = {}
  for (const key of CARD_LLM_KEYS) {
    if (llm[key] !== undefined) safe[key] = llm[key]
  }
  const dropped = Object.keys(llm).filter((k) => !(CARD_LLM_KEYS as readonly string[]).includes(k))
  if (dropped.length > 0) {
    console.warn(`[roleCardLoader] 已过滤角色卡 llm 敏感字段: ${dropped.join(', ')}`)
  }
  return safe
}

const COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const WINDOW_MODES: WindowMode[] = ['mate', 'theater']
const ROLE_MODES = ['agent', 'life'] as const
const LEGACY_WINDOW_MODES: Record<string, WindowMode> = { pet: 'mate' }
const PERFORMANCE_MODES: PerformanceMode[] = ['none', 'sprite', 'layered-sprite', 'live2d', 'spine', 'auto']
const OUTFIT_MODES: OutfitMode[] = ['sprite', 'layered-sprite', 'spine', 'live2d']

const KNOWN_KEYS = new Set([
  'schemaVersion',
  'id',
  'name',
  'displayName',
  'version',
  'kind',
  'provides',
  'color',
  'language',
  'mode',
  'windowMode',
  'greeting',
  'examples',
  'describe',
  'activeOutfitId',
  'performance',
  'voice',
  'asr',
  'llm',
  'persona',
  'resources',
  'seedMemories',
  'license',
  'credits',
  'provenance',
])

export interface RoleCardIssue {
  path: string
  code: string
  message: string
  severity: 'error' | 'warning'
}

export interface RoleCardValidation {
  ok: boolean
  card?: RoleCard
  issues: RoleCardIssue[]
}

type Obj = Record<string, unknown>

function isObject(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isSafeCardRelativePath(value: string): boolean {
  if (!value || value.includes('\0')) return false
  const normalized = value.replace(/\\/g, '/')
  if (normalized.startsWith('/')) return false
  if (/^[A-Za-z]:/.test(normalized)) return false
  return !normalized.split('/').some((part) => part === '..')
}

function text(
  value: unknown,
  path: string,
  issues: RoleCardIssue[],
  opts: { required?: boolean; max?: number; fallback?: string } = {},
): string {
  const max = opts.max ?? MAX_TEXT
  if (value === undefined || value === null) {
    if (opts.required) {
      issues.push({ path, code: 'missing', message: '必填项缺失', severity: 'error' })
    }
    return opts.fallback ?? ''
  }
  if (typeof value !== 'string') {
    issues.push({ path, code: 'type', message: '应为字符串', severity: 'error' })
    return opts.fallback ?? ''
  }
  if (value.length > max) {
    issues.push({ path, code: 'too-long', message: `长度超过 ${max}`, severity: 'error' })
    return value.slice(0, max)
  }
  return value
}

function enumValue<T extends string>(
  value: unknown,
  allowed: T[],
  path: string,
  issues: RoleCardIssue[],
  fallback: T,
): T {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'string' && (allowed as string[]).includes(value)) return value as T
  issues.push({
    path,
    code: 'enum',
    message: `取值必须是 ${allowed.join(' / ')}`,
    severity: 'error',
  })
  return fallback
}

function normalizeWindowMode(value: unknown): unknown {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_WINDOW_MODES, value)
    ? LEGACY_WINDOW_MODES[value]
    : value
}

function relativePath(
  value: unknown,
  path: string,
  issues: RoleCardIssue[],
  required: boolean,
): string | undefined {
  if (value === undefined || value === null) {
    if (required) issues.push({ path, code: 'missing', message: '必填项缺失', severity: 'error' })
    return undefined
  }
  if (typeof value !== 'string' || !value) {
    issues.push({ path, code: 'type', message: '应为非空相对路径', severity: 'error' })
    return undefined
  }
  if (!isSafeCardRelativePath(value)) {
    issues.push({
      path,
      code: 'unsafe-path',
      message: '必须是不逃出角色卡目录的相对路径',
      severity: 'error',
    })
    return undefined
  }
  if (FORBIDDEN_ASSET_EXT_RE.test(value)) {
    issues.push({
      path,
      code: 'unsafe-asset',
      message: '禁止引用含代码执行风险的模型权重或可执行文件（仅允许 .onnx 等安全数据格式）',
      severity: 'error',
    })
    return undefined
  }
  return value
}

function validateAvatar(value: unknown, issues: RoleCardIssue[]): RoleCard['performance']['avatar'] {
  if (value === undefined || value === null) return undefined
  if (!isObject(value)) {
    issues.push({ path: 'performance.avatar', code: 'type', message: '应为对象', severity: 'error' })
    return undefined
  }
  const keys = ['x', 'y', 'radius'] as const
  const valid = keys.every(
    (key) =>
      typeof value[key] === 'number' &&
      Number.isFinite(value[key]) &&
      value[key] >= 0 &&
      value[key] <= (key === 'radius' ? 0.5 : 1),
  )
  if (!valid) {
    issues.push({ path: 'performance.avatar', code: 'range', message: '圆心与半径应在合法范围内', severity: 'error' })
    return undefined
  }
  return { x: value.x as number, y: value.y as number, radius: value.radius as number }
}

function validateLive2DBlock(
  value: unknown,
  path: string,
  issues: RoleCardIssue[],
  required: boolean,
): RoleLive2DConfig | undefined {
  if (value === undefined) {
    if (required) issues.push({ path, code: 'missing', message: 'live2d 模式需要该配置', severity: 'error' })
    return undefined
  }
  if (!isObject(value)) {
    issues.push({ path, code: 'type', message: '应为对象', severity: 'error' })
    return undefined
  }
  const modelPath = relativePath(value.modelPath, `${path}.modelPath`, issues, required)
  return {
    modelPath: modelPath ?? '',
    ...(typeof value.scale === 'number' ? { scale: value.scale } : {}),
    ...(typeof value.xRatio === 'number' ? { xRatio: value.xRatio } : {}),
    ...(typeof value.canvasYRatio === 'number' ? { canvasYRatio: value.canvasYRatio } : {}),
    ...(isObject(value.paramMapping) ? { paramMapping: value.paramMapping as RoleLive2DConfig['paramMapping'] } : {}),
  }
}

function validateSpriteBlock(
  value: unknown,
  path: string,
  issues: RoleCardIssue[],
  required: boolean,
): RoleSpriteConfig | undefined {
  if (value === undefined) {
    if (required) issues.push({ path, code: 'missing', message: 'sprite 模式需要该配置', severity: 'error' })
    return undefined
  }
  if (!isObject(value)) {
    issues.push({ path, code: 'type', message: '应为对象', severity: 'error' })
    return undefined
  }
  const spriteDir = relativePath(value.spriteDir, `${path}.spriteDir`, issues, true)
  const defaultSprite = relativePath(value.defaultSprite, `${path}.defaultSprite`, issues, true)
  if (!spriteDir || !defaultSprite) return undefined
  return {
    spriteDir,
    defaultSprite,
    ...(typeof value.scale === 'number' ? { scale: value.scale } : {}),
  }
}

function validatePatchSpec(
  value: unknown,
  path: string,
  issues: RoleCardIssue[],
): string | LayeredSpritePatch | undefined {
  if (typeof value === 'string') {
    return relativePath(value, path, issues, true)
  }
  if (isObject(value)) {
    const patch = relativePath(value.patch, `${path}.patch`, issues, true)
    if (!patch) return undefined
    const x = typeof value.x === 'number' && Number.isFinite(value.x) ? value.x : undefined
    const y = typeof value.y === 'number' && Number.isFinite(value.y) ? value.y : undefined
    const width =
      typeof value.width === 'number' && Number.isFinite(value.width) && value.width > 0
        ? value.width
        : undefined
    const height =
      typeof value.height === 'number' && Number.isFinite(value.height) && value.height > 0
        ? value.height
        : undefined
    return {
      patch,
      ...(x !== undefined ? { x } : {}),
      ...(y !== undefined ? { y } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
    }
  }
  issues.push({ path, code: 'type', message: '应为相对路径字符串或 { patch, x?, y? } 对象', severity: 'error' })
  return undefined
}

function validateLayeredSpriteBlock(
  value: unknown,
  path: string,
  issues: RoleCardIssue[],
  required: boolean,
): RoleLayeredSpriteConfig | undefined {
  if (value === undefined) {
    if (required) issues.push({ path, code: 'missing', message: 'layered-sprite 模式需要该配置', severity: 'error' })
    return undefined
  }
  if (!isObject(value)) {
    issues.push({ path, code: 'type', message: '应为对象', severity: 'error' })
    return undefined
  }
  const base = relativePath(value.base, `${path}.base`, issues, true)
  if (!base) return undefined

  let expressions: Record<string, string | LayeredSpritePatch> | undefined
  if (value.expressions !== undefined) {
    if (!isObject(value.expressions)) {
      issues.push({ path: `${path}.expressions`, code: 'type', message: '应为表情映射对象', severity: 'error' })
    } else {
      const map: Record<string, string | LayeredSpritePatch> = {}
      for (const [emo, spec] of Object.entries(value.expressions)) {
        const cleanKey = emo.trim().slice(0, 64)
        if (!cleanKey) continue
        const parsed = validatePatchSpec(spec, `${path}.expressions.${cleanKey}`, issues)
        if (parsed) map[cleanKey] = parsed
      }
      if (Object.keys(map).length > 0) expressions = map
    }
  }

  const talkPatch =
    value.talkPatch !== undefined ? validatePatchSpec(value.talkPatch, `${path}.talkPatch`, issues) : undefined
  const blinkPatch =
    value.blinkPatch !== undefined ? validatePatchSpec(value.blinkPatch, `${path}.blinkPatch`, issues) : undefined

  return {
    base,
    ...(typeof value.width === 'number' && value.width > 0 ? { width: value.width } : {}),
    ...(typeof value.height === 'number' && value.height > 0 ? { height: value.height } : {}),
    ...(typeof value.scale === 'number' && Number.isFinite(value.scale) ? { scale: value.scale } : {}),
    ...(expressions ? { expressions } : {}),
    ...(talkPatch ? { talkPatch } : {}),
    ...(blinkPatch ? { blinkPatch } : {}),
  }
}

function validateSpineBlock(
  value: unknown,
  path: string,
  issues: RoleCardIssue[],
  required: boolean,
): RoleSpineConfig | undefined {
  if (value === undefined) {
    if (required) issues.push({ path, code: 'missing', message: 'spine 模式需要该配置', severity: 'error' })
    return undefined
  }
  if (!isObject(value)) {
    issues.push({ path, code: 'type', message: '应为对象', severity: 'error' })
    return undefined
  }
  const skelPath = relativePath(value.skelPath, `${path}.skelPath`, issues, true)
  const atlasPath = relativePath(value.atlasPath, `${path}.atlasPath`, issues, true)
  if (!skelPath || !atlasPath) return undefined
  return {
    skelPath,
    atlasPath,
    ...(typeof value.scale === 'number' ? { scale: value.scale } : {}),
    ...(typeof value.xRatio === 'number' ? { xRatio: value.xRatio } : {}),
    ...(typeof value.yRatio === 'number' ? { yRatio: value.yRatio } : {}),
  }
}

function validateOutfits(value: unknown, issues: RoleCardIssue[]): RoleOutfit[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    issues.push({ path: 'performance.outfits', code: 'type', message: '应为数组', severity: 'error' })
    return undefined
  }
  const outfits: RoleOutfit[] = []
  const seen = new Set<string>()
  value.forEach((item, index) => {
    const at = `performance.outfits[${index}]`
    if (!isObject(item)) {
      issues.push({ path: at, code: 'type', message: '应为对象', severity: 'error' })
      return
    }
    const id = text(item.id, `${at}.id`, issues, { required: true, max: MAX_NAME })
    if (!id) return
    if (!ID_RE.test(id)) {
      issues.push({
        path: `${at}.id`,
        code: 'format',
        message: '只能用字母、数字、下划线或短横线，且以字母或数字开头',
        severity: 'error',
      })
      return
    }
    if (seen.has(id)) {
      issues.push({ path: `${at}.id`, code: 'duplicate', message: '服装 id 重复', severity: 'error' })
      return
    }
    seen.add(id)
    const name = text(item.name, `${at}.name`, issues, { max: MAX_NAME }) || id
    const mode = enumValue(item.mode, OUTFIT_MODES, `${at}.mode`, issues, 'sprite')
    if (mode === 'sprite') {
      const sprite = validateSpriteBlock(item.sprite, `${at}.sprite`, issues, true)
      if (sprite) outfits.push({ id, name, mode, sprite })
      return
    }
    if (mode === 'layered-sprite') {
      const layeredSprite = validateLayeredSpriteBlock(item.layeredSprite, `${at}.layeredSprite`, issues, true)
      if (layeredSprite) outfits.push({ id, name, mode, layeredSprite })
      return
    }
    if (mode === 'live2d') {
      const live2d = validateLive2DBlock(item.live2d, `${at}.live2d`, issues, true)
      if (live2d) outfits.push({ id, name, mode, live2d })
      return
    }
    const spine = validateSpineBlock(item.spine, `${at}.spine`, issues, true)
    if (spine) outfits.push({ id, name, mode, spine })
  })
  return outfits.length ? outfits : undefined
}

function validatePerformance(value: unknown, issues: RoleCardIssue[]): RoleCard['performance'] {
  if (value === undefined || value === null) {
    return { mode: 'none' }
  }
  if (!isObject(value)) {
    issues.push({ path: 'performance', code: 'type', message: '应为对象', severity: 'error' })
    return { mode: 'none' }
  }
  const mode = enumValue(value.mode, PERFORMANCE_MODES, 'performance.mode', issues, 'none')
  const avatarFile =
    value.avatarFile !== undefined
      ? relativePath(value.avatarFile, 'performance.avatarFile', issues, false)
      : undefined
  const live2d = validateLive2DBlock(value.live2d, 'performance.live2d', issues, mode === 'live2d')
  const sprite = validateSpriteBlock(value.sprite, 'performance.sprite', issues, mode === 'sprite')
  const layeredSprite = validateLayeredSpriteBlock(
    value.layeredSprite,
    'performance.layeredSprite',
    issues,
    mode === 'layered-sprite',
  )
  const spine = validateSpineBlock(value.spine, 'performance.spine', issues, mode === 'spine')

  const preferred = Array.isArray(value.preferred)
    ? value.preferred.filter(
        (item): item is 'live2d' | 'sprite' | 'layered-sprite' | 'spine' =>
          item === 'live2d' || item === 'sprite' || item === 'layered-sprite' || item === 'spine',
      )
    : undefined

  const avatar = validateAvatar(value.avatar, issues)
  let transform: RoleCard['performance']['transform']
  if (value.transform !== undefined) {
    const rawTransform: unknown = value.transform
    if (
      !isObject(rawTransform) ||
      !['scale', 'xRatio', 'yRatio'].every(
        (key) => typeof rawTransform[key] === 'number' && Number.isFinite(rawTransform[key]),
      )
    ) {
      issues.push({ path: 'performance.transform', code: 'type', message: '应为缩放与位置数值', severity: 'error' })
    } else {
      transform = {
        scale: Math.max(0.2, Math.min(5, rawTransform.scale as number)),
        xRatio: Math.max(0, Math.min(1, rawTransform.xRatio as number)),
        yRatio: Math.max(0, Math.min(1, rawTransform.yRatio as number)),
      }
    }
  }
  const outfits = validateOutfits(value.outfits, issues)
  let defaultOutfit: string | undefined
  if (outfits) {
    const firstId = outfits[0]?.id ?? ''
    const requested = text(value.defaultOutfit, 'performance.defaultOutfit', issues, { max: MAX_NAME })
    defaultOutfit = requested || firstId
    if (!outfits.some((outfit) => outfit.id === defaultOutfit)) {
      issues.push({
        path: 'performance.defaultOutfit',
        code: 'not-found',
        message: '未指向已有服装，已回退到第一套',
        severity: 'warning',
      })
      defaultOutfit = firstId
    }
  }

  return {
    mode,
    ...(preferred?.length ? { preferred } : {}),
    ...(avatarFile ? { avatarFile } : {}),
    ...(live2d ? { live2d } : {}),
    ...(sprite ? { sprite } : {}),
    ...(layeredSprite ? { layeredSprite } : {}),
    ...(spine ? { spine } : {}),
    ...(avatar ? { avatar } : {}),
    ...(transform ? { transform } : {}),
    ...(outfits ? { outfits, defaultOutfit } : {}),
  }
}

function validateResources(value: unknown, issues: RoleCardIssue[]): RoleResources | undefined {
  if (value === undefined || value === null) return undefined
  if (!isObject(value)) {
    issues.push({ path: 'resources', code: 'type', message: '应为对象', severity: 'warning' })
    return undefined
  }
  const expressions = Array.isArray(value.expressions)
    ? value.expressions
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 64))
        .slice(0, 64)
    : undefined
  const motions = Array.isArray(value.motions)
    ? value.motions
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 64))
        .slice(0, 64)
    : undefined
  let motionLabels: Record<string, string> | undefined
  if (isObject(value.motionLabels)) {
    const labels: Record<string, string> = {}
    for (const [k, v] of Object.entries(value.motionLabels)) {
      if (typeof v === 'string' && k.trim() && v.trim()) {
        labels[k.trim().slice(0, 64)] = v.trim().slice(0, 120)
      }
    }
    if (Object.keys(labels).length > 0) motionLabels = labels
  }
  if (!expressions?.length && !motions?.length && !motionLabels) return undefined
  return {
    ...(expressions?.length ? { expressions } : {}),
    ...(motions?.length ? { motions } : {}),
    ...(motionLabels ? { motionLabels } : {}),
  }
}

function validateVoice(value: unknown, issues: RoleCardIssue[]): RoleVoiceConfig | undefined {
  if (value === undefined || value === null) return undefined
  if (!isObject(value)) {
    issues.push({ path: 'voice', code: 'type', message: '应为对象', severity: 'error' })
    return undefined
  }
  const rawRef = value.configRef !== undefined ? value.configRef : value.config
  const configRef = rawRef !== undefined ? relativePath(rawRef, 'voice.configRef', issues, false) : undefined
  const onnxModelDir =
    value.onnxModelDir !== undefined ? relativePath(value.onnxModelDir, 'voice.onnxModelDir', issues, false) : undefined
  const referenceAudio =
    value.referenceAudio !== undefined
      ? relativePath(value.referenceAudio, 'voice.referenceAudio', issues, false)
      : undefined

  let emotions: Record<string, RoleVoiceEmotionSample> | undefined
  if (value.emotions !== undefined) {
    if (!isObject(value.emotions)) {
      issues.push({ path: 'voice.emotions', code: 'type', message: '应为情绪样本映射对象', severity: 'error' })
    } else {
      const map: Record<string, RoleVoiceEmotionSample> = {}
      for (const [emo, sample] of Object.entries(value.emotions)) {
        const key = emo.trim().slice(0, 64)
        if (!key || !isObject(sample)) continue
        const refAudio =
          sample.referenceAudio !== undefined
            ? relativePath(sample.referenceAudio, `voice.emotions.${key}.referenceAudio`, issues, false)
            : undefined
        const refText = typeof sample.referenceText === 'string' ? sample.referenceText.trim().slice(0, 1000) : undefined
        const refLang =
          typeof sample.referenceLanguage === 'string' ? sample.referenceLanguage.trim().slice(0, 16) : undefined
        const cloudVoice = typeof sample.cloudVoice === 'string' ? sample.cloudVoice.trim().slice(0, 128) : undefined
        const cloudStyle = typeof sample.cloudStyle === 'string' ? sample.cloudStyle.trim().slice(0, 64) : undefined
        if (refAudio || refText || cloudVoice || cloudStyle) {
          map[key] = {
            ...(refAudio ? { referenceAudio: refAudio } : {}),
            ...(refText ? { referenceText: refText } : {}),
            ...(refLang ? { referenceLanguage: refLang } : {}),
            ...(cloudVoice ? { cloudVoice } : {}),
            ...(cloudStyle ? { cloudStyle } : {}),
          }
        }
      }
      if (Object.keys(map).length > 0) emotions = map
    }
  }

  return {
    ...(typeof value.engine === 'string' ? { engine: value.engine.trim().slice(0, 64) } : {}),
    ...(typeof value.modelFormat === 'string' ? { modelFormat: value.modelFormat.trim().slice(0, 32) } : {}),
    ...(configRef !== undefined ? { configRef } : {}),
    ...(typeof value.characterName === 'string' && value.characterName.trim()
      ? { characterName: value.characterName.trim().slice(0, 64) }
      : {}),
    ...(onnxModelDir ? { onnxModelDir } : {}),
    ...(referenceAudio ? { referenceAudio } : {}),
    ...(typeof value.referenceText === 'string' && value.referenceText.trim()
      ? { referenceText: value.referenceText.trim().slice(0, 1000) }
      : {}),
    ...(typeof value.referenceLanguage === 'string' && value.referenceLanguage.trim()
      ? { referenceLanguage: value.referenceLanguage.trim().slice(0, 16) }
      : {}),
    ...(typeof value.outputLanguage === 'string' && value.outputLanguage.trim()
      ? { outputLanguage: value.outputLanguage.trim().slice(0, 16) }
      : {}),
    ...(typeof value.cloudVoice === 'string' && value.cloudVoice.trim()
      ? { cloudVoice: value.cloudVoice.trim().slice(0, 128) }
      : {}),
    ...(emotions ? { emotions } : {}),
  }
}

function validateSeedMemories(value: unknown, issues: RoleCardIssue[]): RoleSeedMemory[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) {
    issues.push({ path: 'seedMemories', code: 'type', message: '应为数组', severity: 'warning' })
    return undefined
  }
  const out: RoleSeedMemory[] = []
  for (const item of value.slice(0, 100)) {
    if (!isObject(item) || typeof item.text !== 'string' || !item.text.trim()) continue
    const kind = item.kind === 'episode' ? 'episode' : 'fact'
    const entity =
      item.entity === 'character' || item.entity === 'relationship' || item.entity === 'user'
        ? item.entity
        : 'character'
    const importance =
      typeof item.importance === 'number' && Number.isFinite(item.importance)
        ? Math.min(10, Math.max(1, Math.round(item.importance)))
        : 6
    out.push({ kind, entity, text: item.text.trim().slice(0, 500), importance })
  }
  return out.length > 0 ? out : undefined
}

function validatePersona(value: unknown, issues: RoleCardIssue[]): RoleCard['persona'] {
  if (!isObject(value)) {
    issues.push({ path: 'persona', code: 'missing', message: '必填项缺失', severity: 'error' })
    return { description: '', personality: '' }
  }
  return {
    description: text(value.description, 'persona.description', issues, { required: true }),
    personality: text(value.personality, 'persona.personality', issues, { required: true }),
    ...(value.scenario !== undefined
      ? { scenario: text(value.scenario, 'persona.scenario', issues, { max: MAX_TEXT }) }
      : {}),
    ...(value.rules !== undefined
      ? { rules: text(value.rules, 'persona.rules', issues, { max: MAX_TEXT }) }
      : {}),
    ...(value.userIdentity !== undefined
      ? { userIdentity: text(value.userIdentity, 'persona.userIdentity', issues, { max: 2000 }) }
      : {}),
    ...(value.userTerm !== undefined
      ? { userTerm: text(value.userTerm, 'persona.userTerm', issues, { max: 200 }) }
      : {}),
  }
}

export function validateRoleCard(raw: unknown, folderName = ''): RoleCardValidation {
  const issues: RoleCardIssue[] = []
  if (!isObject(raw)) {
    return { ok: false, issues: [{ path: '', code: 'type', message: '角色卡必须是 JSON 对象', severity: 'error' }] }
  }

  if (raw.schemaVersion !== undefined) {
    const version = raw.schemaVersion
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
      issues.push({ path: 'schemaVersion', code: 'type', message: '应为正整数', severity: 'error' })
    } else if (version > CARD_SCHEMA_VERSION) {
      issues.push({
        path: 'schemaVersion',
        code: 'version',
        message: `该卡需要更新的 OpenGal（卡版本 ${version}，当前支持 ${CARD_SCHEMA_VERSION}）`,
        severity: 'error',
      })
    }
  }

  for (const key of Object.keys(raw)) {
    if (!KNOWN_KEYS.has(key)) {
      issues.push({ path: key, code: 'unknown-key', message: '未知字段，已忽略', severity: 'warning' })
    }
  }

  const name = text(raw.name, 'name', issues, { required: true, max: MAX_NAME })
  if (!name.trim()) {
    issues.push({ path: 'name', code: 'empty', message: '不能为空', severity: 'error' })
  }

  let id = folderName
  if (raw.id !== undefined) {
    if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) {
      issues.push({
        path: 'id',
        code: 'format',
        message: '只能包含字母、数字、下划线和短横线，且以字母或数字开头（最长 64）；已改用目录名',
        severity: 'warning',
      })
    } else {
      id = raw.id
    }
  }

  const color = raw.color
  if (color !== undefined && (typeof color !== 'string' || !COLOR_RE.test(color))) {
    issues.push({ path: 'color', code: 'format', message: '应为 #RGB / #RRGGBB 形式的颜色，已忽略', severity: 'warning' })
  }

  if (raw.llm !== undefined) {
    if (!isObject(raw.llm)) {
      issues.push({ path: 'llm', code: 'type', message: '应为对象', severity: 'error' })
    } else {
      const dropped = Object.keys(raw.llm).filter(
        (key) => !(CARD_LLM_KEYS as readonly string[]).includes(key),
      )
      for (const key of dropped) {
        issues.push({
          path: `llm.${key}`,
          code: 'forbidden-key',
          message: '角色卡不允许覆盖该项（endpoint 与密钥只能来自全局配置），已丢弃',
          severity: 'warning',
        })
      }
    }
  }

  const voice = validateVoice(raw.voice, issues)
  const resources = validateResources(raw.resources, issues)
  const seedMemories = validateSeedMemories(raw.seedMemories, issues)

  let asr: RoleCard['asr']
  if (raw.asr !== undefined) {
    if (!isObject(raw.asr)) {
      issues.push({ path: 'asr', code: 'type', message: '应为对象', severity: 'error' })
    } else {
      asr = {
        ...(typeof raw.asr.enabled === 'boolean' ? { enabled: raw.asr.enabled } : {}),
        ...(raw.asr.language === 'zh' || raw.asr.language === 'ja' || raw.asr.language === 'en'
          ? { language: raw.asr.language }
          : {}),
      }
    }
  }

  let examples: RoleCard['examples']
  if (Array.isArray(raw.examples)) {
    const parsedExamples = raw.examples
      .filter((item): item is Obj => isObject(item))
      .map((item) => ({
        user: typeof item.user === 'string' ? item.user.trim().slice(0, 2000) : '',
        assistant: typeof item.assistant === 'string' ? item.assistant.trim().slice(0, 4000) : '',
      }))
      .filter((item) => item.user && item.assistant)
      .slice(0, 40)
    if (parsedExamples.length > 0) examples = parsedExamples
  }

  let describe: RoleCard['describe']
  if (isObject(raw.describe)) {
    const summary = typeof raw.describe.summary === 'string' ? raw.describe.summary.trim().slice(0, 500) : undefined
    const tags = Array.isArray(raw.describe.tags)
      ? raw.describe.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 20)
      : undefined
    if (summary || tags?.length) {
      describe = {
        ...(summary ? { summary } : {}),
        ...(tags?.length ? { tags } : {}),
      }
    }
  }

  const mode =
    raw.mode !== undefined
      ? enumValue(raw.mode, [...ROLE_MODES], 'mode', issues, 'agent')
      : undefined
  const greeting =
    typeof raw.greeting === 'string' && raw.greeting.trim()
      ? text(raw.greeting, 'greeting', issues, { max: 2000 }).trim()
      : undefined
  const activeOutfitId =
    typeof raw.activeOutfitId === 'string' && ID_RE.test(raw.activeOutfitId)
      ? raw.activeOutfitId
      : undefined

  const card: RoleCard = {
    id,
    name: name.trim(),
    ...(mode ? { mode } : {}),
    windowMode: enumValue(
      normalizeWindowMode(raw.windowMode),
      WINDOW_MODES,
      'windowMode',
      issues,
      'mate',
    ),
    performance: validatePerformance(raw.performance, issues),
    persona: validatePersona(raw.persona, issues),
    ...(raw.displayName !== undefined
      ? { displayName: text(raw.displayName, 'displayName', issues, { max: MAX_NAME }) }
      : {}),
    ...(typeof color === 'string' && COLOR_RE.test(color) ? { color } : {}),
    ...(raw.language !== undefined
      ? { language: text(raw.language, 'language', issues, { max: MAX_NAME }) }
      : {}),
    ...(greeting ? { greeting } : {}),
    ...(examples ? { examples } : {}),
    ...(describe ? { describe } : {}),
    ...(activeOutfitId ? { activeOutfitId } : {}),
    ...(resources ? { resources } : {}),
    ...(seedMemories ? { seedMemories } : {}),
    ...(voice ? { voice } : {}),
    ...(asr ? { asr } : {}),
    ...(isObject(raw.llm) ? { llm: sanitizeCardLlm(raw.llm) } : {}),
  }

  const ok = issues.every((issue) => issue.severity !== 'error')
  return ok ? { ok, card, issues } : { ok, issues }
}
