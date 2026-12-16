import fs from 'node:fs'
import path from 'node:path'
import type {
  LayeredSpriteFrames,
  LayeredSpritePatch,
  ResolvedLayeredPatch,
  RoleCardEntry,
  RoleLayeredSpriteConfig,
  RoleOutfitEntry,
  RoleSpriteConfig,
  RoleStaticCapabilities,
  SpriteFrames,
} from '@shared/types'
import { STANDARD_EMOTIONS } from '@shared/role'
import { validateRoleCard, type RoleCardIssue } from '@shared/role/cardSchema'
import { getDataRoot, getModRoot, toRoleUrl, toModUrl } from '../infra/paths'
import { readRoleSummaryCache } from '../memory/store/roleState'
import { listModsByCapability } from '../extension/modScanner'
import { getRolesRoot, readRoleMeta, reconcileDuplicateRoleIds } from './store'

const MANIFEST_FILE = 'opengal.json'

export interface LoadedRoleCard {
  entry: RoleCardEntry
  issues: RoleCardIssue[]
}

function manifestToCard(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const manifest = raw as Record<string, unknown>
  const card: Record<string, unknown> = { ...manifest }
  for (const key of ['license', 'credits', 'provenance']) {
    delete card[key]
  }
  const voice = card.voice as Record<string, unknown> | undefined
  if (voice && typeof voice.config === 'string' && voice.configRef === undefined) {
    card.voice = { ...voice, configRef: voice.config }
  }
  return card
}

function cardFileUrl(rootPath: string, relPath: string, owned: boolean): string | undefined {
  const file = path.resolve(rootPath, relPath)
  const relative = path.relative(rootPath, file)
  if (relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(file)) return undefined
  return owned ? toRoleUrl(file) : toModUrl(file)
}

function resolveAvatarFileUrl(rootPath: string, explicitAvatarFile: string | undefined, owned: boolean): string | undefined {
  const candidates = [
    ...(explicitAvatarFile ? [explicitAvatarFile] : []),
    'avatar.png',
    'avatar.webp',
    'avatar.jpg',
    'images/avatar.png',
    'sprites/avatar.png',
  ]
  for (const rel of candidates) {
    const url = cardFileUrl(rootPath, rel, owned)
    if (url) return url
  }
  return undefined
}

function resolvePatch(
  rootPath: string,
  spec: string | LayeredSpritePatch | undefined,
  owned: boolean,
): ResolvedLayeredPatch | undefined {
  if (!spec) return undefined
  const rel = typeof spec === 'string' ? spec : spec.patch
  const url = cardFileUrl(rootPath, rel, owned)
  if (!url) return undefined
  return {
    url,
    x: typeof spec === 'object' && typeof spec.x === 'number' ? spec.x : 0,
    y: typeof spec === 'object' && typeof spec.y === 'number' ? spec.y : 0,
    ...(typeof spec === 'object' && typeof spec.width === 'number' && spec.width > 0
      ? { width: spec.width }
      : {}),
    ...(typeof spec === 'object' && typeof spec.height === 'number' && spec.height > 0
      ? { height: spec.height }
      : {}),
  }
}

function layeredSpriteFramesOf(
  rootPath: string,
  cfg: RoleLayeredSpriteConfig,
  owned: boolean,
): LayeredSpriteFrames | undefined {
  const baseUrl = cardFileUrl(rootPath, cfg.base, owned)
  if (!baseUrl) return undefined
  const expressions: Record<string, ResolvedLayeredPatch> = {}
  if (cfg.expressions) {
    for (const [emo, spec] of Object.entries(cfg.expressions)) {
      const resolved = resolvePatch(rootPath, spec, owned)
      if (resolved) expressions[emo] = resolved
    }
  }
  const talk = resolvePatch(rootPath, cfg.talkPatch, owned)
  const blink = resolvePatch(rootPath, cfg.blinkPatch, owned)
  return {
    baseUrl,
    ...(cfg.width ? { width: cfg.width } : {}),
    ...(cfg.height ? { height: cfg.height } : {}),
    ...(cfg.scale ? { scale: cfg.scale } : {}),
    expressions,
    ...(talk ? { talk } : {}),
    ...(blink ? { blink } : {}),
  }
}

/** 静态读取 Live2D model3.json 的表情与动作定义，彻底脱离前端画布是否已挂载 */
function inspectLive2DModelJson(
  rootPath: string,
  modelRelPath: string | undefined,
): { expressions: string[]; motions: string[] } {
  if (!modelRelPath) return { expressions: [], motions: [] }
  const abs = path.resolve(rootPath, modelRelPath)
  const rel = path.relative(rootPath, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(abs)) {
    return { expressions: [], motions: [] }
  }
  try {
    const raw = JSON.parse(fs.readFileSync(abs, 'utf-8')) as {
      FileReferences?: {
        Expressions?: Array<{ Name?: unknown }>
        Motions?: Record<string, unknown>
      }
    }
    const refs = raw.FileReferences
    const expressions = Array.isArray(refs?.Expressions)
      ? refs.Expressions
          .map((item) => (typeof item?.Name === 'string' ? item.Name.trim() : ''))
          .filter(Boolean)
      : []
    const motions =
      refs?.Motions && typeof refs.Motions === 'object' && !Array.isArray(refs.Motions)
        ? Object.keys(refs.Motions).filter((k) => k.trim().length > 0)
        : []
    return { expressions, motions }
  } catch {
    return { expressions: [], motions: [] }
  }
}

function buildStaticCapabilities(entry: RoleCardEntry): RoleStaticCapabilities {
  const expressions = new Set<string>()
  const motions = new Set<string>()
  const voiceEmotions = new Set<string>()

  if (entry.resources?.expressions) {
    for (const e of entry.resources.expressions) expressions.add(e)
  }
  if (entry.resources?.motions) {
    for (const m of entry.resources.motions) motions.add(m)
  }

  if (entry.spriteFrames) {
    expressions.add('neutral')
    if (entry.spriteFrames.happy) expressions.add('happy')
    if (entry.spriteFrames.sad) expressions.add('sad')
    if (entry.spriteFrames.emotions) {
      for (const e of Object.keys(entry.spriteFrames.emotions)) expressions.add(e)
    }
  }

  if (entry.layeredSpriteFrames) {
    expressions.add('neutral')
    for (const e of Object.keys(entry.layeredSpriteFrames.expressions)) expressions.add(e)
  }

  if (entry.performance.live2d?.modelPath) {
    const inspected = inspectLive2DModelJson(entry.rootPath, entry.performance.live2d.modelPath)
    for (const e of inspected.expressions) expressions.add(e)
    for (const m of inspected.motions) motions.add(m)
  }

  const voiceCfg = readRoleVoiceConfig(entry)
  const rawVoiceEmotions =
    entry.voice?.emotions ??
    (voiceCfg?.emotions && typeof voiceCfg.emotions === 'object' && !Array.isArray(voiceCfg.emotions)
      ? (voiceCfg.emotions as Record<string, unknown>)
      : undefined)
  if (rawVoiceEmotions) {
    for (const k of Object.keys(rawVoiceEmotions)) {
      if (k.trim()) {
        voiceEmotions.add(k.trim())
        expressions.add(k.trim())
      }
    }
  }

  // 无外观或未显式枚举表情的角色，仍保留标准情绪标签供语气锚定与按需多情绪 TTS 选择
  if (expressions.size === 0 && (entry.performance.mode === 'none' || Boolean(entry.voice))) {
    for (const std of STANDARD_EMOTIONS) expressions.add(std)
  }

  return {
    expressions: [...expressions],
    motions: [...motions],
    motionLabels: { ...(entry.resources?.motionLabels ?? {}) },
    voiceEmotions: [...voiceEmotions],
  }
}

function normalizeEntry(
  folderName: string,
  rootPath: string,
  raw: unknown,
  owned: boolean,
): LoadedRoleCard | null {
  const result = validateRoleCard(raw, folderName)
  if (!result.card) {
    const detail = result.issues
      .filter((issue) => issue.severity === 'error')
      .map((issue) => `${issue.path || '<root>'}: ${issue.message}`)
      .join('; ')
    console.warn(`[roleCardLoader] 角色卡校验失败 (${folderName}): ${detail || '未知原因'}`)
    return null
  }
  const meta = owned ? readRoleMeta(rootPath) : null
  const summary = owned ? readRoleSummaryCache(rootPath) : undefined
  const avatarFileUrl = resolveAvatarFileUrl(rootPath, result.card.performance.avatarFile, owned)
  const entry: RoleCardEntry = {
    ...result.card,
    rootPath,
    folderName,
    builtin: !owned,
    ...(meta?.templateId ? { templateId: meta.templateId } : {}),
    ...(summary ? { summary } : {}),
    ...(avatarFileUrl ? { avatarFileUrl } : {}),
  }
  const sprite = entry.performance.sprite
  if (sprite && (entry.performance.mode === 'sprite' || entry.performance.mode === 'auto')) {
    entry.spriteFrames = spriteFramesOf(rootPath, sprite, owned)
  }
  const layered = entry.performance.layeredSprite
  if (layered && (entry.performance.mode === 'layered-sprite' || entry.performance.mode === 'auto')) {
    entry.layeredSpriteFrames = layeredSpriteFramesOf(rootPath, layered, owned)
  }
  const spine = entry.performance.spine
  if (spine && (entry.performance.mode === 'spine' || entry.performance.mode === 'auto')) {
    const skel = cardFileUrl(rootPath, spine.skelPath, owned)
    const atlas = cardFileUrl(rootPath, spine.atlasPath, owned)
    if (skel && atlas) {
      entry.spineSkelUrl = skel
      entry.spineAtlasUrl = atlas
    }
  }
  if (entry.performance.outfits) {
    const outfits: RoleOutfitEntry[] = []
    for (const outfit of entry.performance.outfits) {
      if (outfit.mode === 'sprite' && outfit.sprite) {
        const frames = spriteFramesOf(rootPath, outfit.sprite, owned)
        if (frames) outfits.push({ ...outfit, spriteFrames: frames })
        continue
      }
      if (outfit.mode === 'layered-sprite' && outfit.layeredSprite) {
        const frames = layeredSpriteFramesOf(rootPath, outfit.layeredSprite, owned)
        if (frames) outfits.push({ ...outfit, layeredSpriteFrames: frames })
        continue
      }
      if (outfit.mode === 'spine' && outfit.spine) {
        const skel = cardFileUrl(rootPath, outfit.spine.skelPath, owned)
        const atlas = cardFileUrl(rootPath, outfit.spine.atlasPath, owned)
        if (skel && atlas) outfits.push({ ...outfit, spineSkelUrl: skel, spineAtlasUrl: atlas })
        continue
      }
      if (outfit.mode === 'live2d' && outfit.live2d) {
        outfits.push({ ...outfit })
      }
    }
    if (outfits.length) entry.outfitEntries = outfits
  }
  entry.staticCapabilities = buildStaticCapabilities(entry)
  return { entry, issues: result.issues }
}

function spriteFramesOf(rootPath: string, sprite: RoleSpriteConfig, owned: boolean): SpriteFrames | undefined {
  const dir = path.join(rootPath, sprite.spriteDir)
  const frame = (name: string): string | undefined => {
    const file = path.join(dir, name)
    const relative = path.relative(rootPath, file)
    if (relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(file)) return undefined
    return owned ? toRoleUrl(file) : toModUrl(file)
  }
  const anyPng = (): string | undefined => {
    try {
      const file = fs.readdirSync(dir).find((name) => /\.png$/i.test(name))
      return file ? frame(file) : undefined
    } catch {
      return undefined
    }
  }
  const idle = frame(sprite.defaultSprite) ?? anyPng()
  if (!idle) return undefined
  return {
    idle,
    blink: frame('blink.png') ?? frame('blink.svg'),
    talk: frame('talk.png') ?? frame('talk.svg'),
    blinkTalk: frame('blink-talk.png'),
    happy: frame('happy.png'),
    sad: frame('sad.png'),
    ...(emotionFramesOf(rootPath, dir, owned) ?? {}),
  }
}

function emotionFramesOf(
  rootPath: string,
  spriteDir: string,
  owned: boolean,
): { emotions?: Record<string, string> } | undefined {
  const RESERVED = new Set(['idle', 'blink', 'talk', 'blink-talk', 'happy', 'sad'])
  const emotions: Record<string, string> = {}
  const collect = (dir: string, skipReserved: boolean): void => {
    if (!fs.existsSync(dir)) return
    for (const file of fs.readdirSync(dir)) {
      if (!/\.png$/i.test(file)) continue
      const name = file.slice(0, -4).trim()
      if (!name || (skipReserved && RESERVED.has(name))) continue
      if (name in emotions) continue
      const url = cardFileUrl(rootPath, path.relative(rootPath, path.join(dir, file)), owned)
      if (url) emotions[name] = url
    }
  }
  collect(path.join(spriteDir, 'emotions'), false)
  collect(spriteDir, true)
  return Object.keys(emotions).length ? { emotions } : undefined
}

function loadCardFromFolder(folderName: string, folderPath: string, owned: boolean): LoadedRoleCard | null {
  const manifestPath = path.join(folderPath, MANIFEST_FILE)
  if (!fs.existsSync(manifestPath)) return null

  try {
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as unknown
    const result = normalizeEntry(folderName, folderPath, manifestToCard(raw), owned)
    if (!result) return null
    for (const issue of result.issues) {
      if (issue.severity === 'warning') {
        console.warn(`[roleCardLoader] ${folderName} ${issue.path}: ${issue.message}`)
      }
    }
    return result
  } catch (err) {
    console.error(`[roleCardLoader] failed to load ${manifestPath}:`, err)
    return null
  }
}

export function listOwnedRoleCardsDetailed(dataRoot = getDataRoot()): LoadedRoleCard[] {
  const ownedRoot = getRolesRoot(dataRoot)
  if (!fs.existsSync(ownedRoot)) return []

  reconcileDuplicateRoleIds(dataRoot)

  const loaded: LoadedRoleCard[] = []
  const seen = new Set<string>()
  for (const folder of fs.readdirSync(ownedRoot, { withFileTypes: true })) {
    if (!folder.isDirectory() || folder.name === '_system') continue
    const result = loadCardFromFolder(folder.name, path.join(ownedRoot, folder.name), true)
    if (!result || seen.has(result.entry.id)) continue
    seen.add(result.entry.id)
    loaded.push(result)
  }
  return loaded
}

export function listOwnedRoleCards(dataRoot = getDataRoot()): RoleCardEntry[] {
  return listOwnedRoleCardsDetailed(dataRoot).map((item) => item.entry)
}

export function listRoleTemplatesDetailed(modRoot = getModRoot()): LoadedRoleCard[] {
  const loaded: LoadedRoleCard[] = []
  const seen = new Set<string>()
  for (const mod of listModsByCapability('role-template', modRoot)) {
    const result = loadCardFromFolder(mod.folderName, mod.rootPath, false)
    if (!result || seen.has(result.entry.id)) continue
    seen.add(result.entry.id)
    loaded.push(result)
  }
  return loaded
}

export function listRoleTemplates(modRoot = getModRoot()): RoleCardEntry[] {
  return listRoleTemplatesDetailed(modRoot).map((item) => item.entry)
}

export function listRoleCardsDetailed(): LoadedRoleCard[] {
  const loaded: LoadedRoleCard[] = []
  const seen = new Set<string>()
  for (const item of [...listOwnedRoleCardsDetailed(), ...listRoleTemplatesDetailed()]) {
    if (seen.has(item.entry.id)) continue
    seen.add(item.entry.id)
    loaded.push(item)
  }
  return loaded
}

export function listRoleCards(): RoleCardEntry[] {
  return listRoleCardsDetailed().map((item) => item.entry)
}

export function getOwnedRoleCard(id: string, dataRoot = getDataRoot()): RoleCardEntry | null {
  return listOwnedRoleCards(dataRoot).find((c) => c.id === id) ?? null
}

export function getRoleCard(id: string): RoleCardEntry | null {
  return listRoleCards().find((c) => c.id === id) ?? null
}

export function readRoleVoiceConfig(card: RoleCardEntry): Record<string, unknown> | null {
  if (!card.voice) return null
  let fromFile: Record<string, unknown> = {}
  if (card.voice.configRef) {
    const abs = path.isAbsolute(card.voice.configRef)
      ? card.voice.configRef
      : path.join(card.rootPath, card.voice.configRef)
    const rel = path.relative(card.rootPath, abs)
    if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(abs)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(abs, 'utf-8')) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          fromFile = parsed as Record<string, unknown>
        }
      } catch (err) {
        console.error(`[roleCardLoader] failed to read voice config ${abs}:`, err)
      }
    }
  }
  const inline: Record<string, unknown> = {}
  for (const key of [
    'engine',
    'modelFormat',
    'characterName',
    'onnxModelDir',
    'referenceAudio',
    'referenceText',
    'referenceLanguage',
    'outputLanguage',
    'cloudVoice',
    'emotions',
  ] as const) {
    if (card.voice[key] !== undefined) inline[key] = card.voice[key]
  }
  const merged = { ...fromFile, ...inline }
  return Object.keys(merged).length > 0 ? merged : null
}

export function resolveRoleVoiceFile(card: RoleCardEntry, relOrAbs: string): string {
  if (!relOrAbs) return ''
  const assertInsideRoleRoot = (abs: string): string => {
    const rel = path.relative(card.rootPath, abs)
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`语音资源路径越出角色目录: ${relOrAbs}`)
    }
    return abs
  }
  if (path.isAbsolute(relOrAbs)) return assertInsideRoleRoot(relOrAbs)
  const fromRoot = path.resolve(card.rootPath, relOrAbs)
  if (fs.existsSync(fromRoot)) return assertInsideRoleRoot(fromRoot)

  const voiceConfigRef = card.voice?.configRef
  if (voiceConfigRef) {
    const voiceConfigDir = path.dirname(path.resolve(card.rootPath, voiceConfigRef))
    const fromVoiceDir = path.resolve(voiceConfigDir, relOrAbs)
    if (fs.existsSync(fromVoiceDir)) return assertInsideRoleRoot(fromVoiceDir)
  }
  return assertInsideRoleRoot(fromRoot)
}
