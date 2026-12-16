import fs from 'node:fs'
import path from 'node:path'
import { validateRoleCard } from '@shared/role/cardSchema'
import type {
  RoleCard,
  RoleCardEditableFields,
  RoleCardSaveResult,
  RoleOwnedAssetEntry,
} from '@shared/types'
import { getDataRoot, toRoleUrl } from '../infra/paths'
import { getRolesRoot, sanitizeFolderName } from './store'

const MANIFEST_FILE = 'opengal.json'

interface OwnedCardFile {
  file: string
  folderName: string
  raw: Record<string, unknown>
}

function readObject(file: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf-8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

function findOwnedCard(roleId: string, dataRoot: string): OwnedCardFile {
  const root = getRolesRoot(dataRoot)
  if (!fs.existsSync(root)) {
    throw new Error('没有可编辑的角色，请先从角色市场创建一个角色')
  }

  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const folderPath = path.join(root, entry.name)
    const file = path.join(folderPath, MANIFEST_FILE)
    if (!fs.existsSync(file)) continue

    const raw = readObject(file)
    if (!raw) continue
    const result = validateRoleCard(raw, entry.name)
    if (result.card?.id === roleId) return { file, folderName: entry.name, raw }
  }

  throw new Error('这是市场模板，不能直接修改；请先从角色市场创建自己的角色')
}

function mergeCard(raw: Record<string, unknown>, fields: RoleCardEditableFields): Record<string, unknown> {
  const next: Record<string, unknown> = { ...raw }

  if (fields.displayName !== undefined) {
    const displayName = fields.displayName.trim()
    if (displayName) next.displayName = displayName
    else delete next.displayName
  }
  if (fields.color !== undefined) {
    if (fields.color) next.color = fields.color
    else delete next.color
  }
  if (fields.language !== undefined) {
    const language = fields.language.trim()
    if (language) next.language = language
    else delete next.language
  }
  if (fields.mode !== undefined) {
    next.mode = fields.mode
  }
  if (fields.greeting !== undefined) {
    const greeting = fields.greeting.trim()
    if (greeting) next.greeting = greeting
    else delete next.greeting
  }
  if (fields.examples !== undefined) {
    if (fields.examples.length > 0) next.examples = fields.examples
    else delete next.examples
  }
  if (fields.activeOutfitId !== undefined) {
    const outfitId = fields.activeOutfitId.trim()
    if (outfitId) next.activeOutfitId = outfitId
    else delete next.activeOutfitId
  }

  if (
    fields.avatar !== undefined ||
    fields.transform !== undefined ||
    fields.performanceMode !== undefined ||
    fields.layeredSprite !== undefined
  ) {
    const performance = raw.performance && typeof raw.performance === 'object' && !Array.isArray(raw.performance)
      ? raw.performance as Record<string, unknown>
      : {}
    const nextPerformance: Record<string, unknown> = { ...performance }
    if (fields.avatar) nextPerformance.avatar = fields.avatar
    else if (fields.avatar === null) delete nextPerformance.avatar
    if (fields.transform) nextPerformance.transform = fields.transform
    if (fields.performanceMode !== undefined) nextPerformance.mode = fields.performanceMode
    if (fields.layeredSprite) nextPerformance.layeredSprite = fields.layeredSprite
    else if (fields.layeredSprite === null) delete nextPerformance.layeredSprite
    next.performance = nextPerformance
  }

  if (fields.voice !== undefined) {
    if (fields.voice === null) {
      delete next.voice
    } else {
      const prevVoice =
        raw.voice && typeof raw.voice === 'object' && !Array.isArray(raw.voice)
          ? (raw.voice as Record<string, unknown>)
          : {}
      const mergedVoice: Record<string, unknown> = { ...prevVoice, ...fields.voice }
      if (fields.voice.configRef !== undefined) {
        if (fields.voice.configRef) mergedVoice.config = fields.voice.configRef
        else delete mergedVoice.config
        delete mergedVoice.configRef
      }
      if (fields.voice.emotions !== undefined) {
        const cleanedEmotions: Record<string, unknown> = {}
        for (const [emo, sample] of Object.entries(fields.voice.emotions)) {
          const key = emo.trim()
          if (!key || !sample) continue
          const hasAny =
            Boolean(sample.referenceAudio?.trim()) ||
            Boolean(sample.referenceText?.trim()) ||
            Boolean(sample.cloudStyle?.trim()) ||
            Boolean(sample.cloudVoice?.trim())
          if (hasAny) cleanedEmotions[key] = sample
        }
        if (Object.keys(cleanedEmotions).length > 0) mergedVoice.emotions = cleanedEmotions
        else delete mergedVoice.emotions
      }
      for (const k of Object.keys(mergedVoice)) {
        if (mergedVoice[k] === '' || mergedVoice[k] === undefined) delete mergedVoice[k]
      }
      if (Object.keys(mergedVoice).length > 0) next.voice = mergedVoice
      else delete next.voice
    }
  }

  const persona = raw.persona && typeof raw.persona === 'object' && !Array.isArray(raw.persona)
    ? raw.persona as Record<string, unknown>
    : {}
  next.persona = { ...persona, ...fields.persona }
  return next
}

function writeWithBackup(file: string, content: string): void {
  const backup = `${file}.bak`
  fs.copyFileSync(file, backup)

  const temporary = `${file}.tmp`
  fs.writeFileSync(temporary, content, 'utf-8')
  try {
    fs.renameSync(temporary, file)
  } catch {
    // Windows 在个别文件系统上不允许 rename 覆盖；备份已写入，退回直接覆盖
    fs.writeFileSync(file, content, 'utf-8')
    fs.rmSync(temporary, { force: true })
  }
}

export function saveRoleCard(
  roleId: string,
  fields: RoleCardEditableFields,
  dataRoot = getDataRoot(),
): RoleCardSaveResult {
  const found = findOwnedCard(roleId, dataRoot)
  const merged = mergeCard(found.raw, fields)
  const validation = validateRoleCard(merged, found.folderName)
  if (!validation.ok || !validation.card) {
    const detail = validation.issues
      .filter((issue) => issue.severity === 'error')
      .map((issue) => `${issue.path || '<root>'}：${issue.message}`)
      .join('；')
    throw new Error(`角色卡校验失败：${detail || '请检查填写内容'}`)
  }

  writeWithBackup(found.file, `${JSON.stringify(merged, null, 2)}\n`)
  return {
    card: validation.card as RoleCard,
    warnings: validation.issues
      .filter((issue) => issue.severity === 'warning')
      .map((issue) => `${issue.path || '<root>'}：${issue.message}`),
  }
}

const IMAGE_ASSET_EXT_RE = /\.(?:png|webp|jpg|jpeg)$/i
const AUDIO_ASSET_EXT_RE = /\.(?:wav|mp3|ogg|opus|flac)$/i
const SKIP_SCAN_DIRS = new Set(['attachments', 'voices', 'logs'])

export function listOwnedRoleAssets(
  roleId: string,
  kind: 'image' | 'audio',
  dataRoot = getDataRoot(),
): RoleOwnedAssetEntry[] {
  const found = findOwnedCard(roleId, dataRoot)
  const roleDir = path.dirname(found.file)
  const extRe = kind === 'image' ? IMAGE_ASSET_EXT_RE : AUDIO_ASSET_EXT_RE
  const out: RoleOwnedAssetEntry[] = []

  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      const rel = path.relative(roleDir, full).replace(/\\/g, '/')
      const top = rel.split('/')[0] ?? ''
      if (entry.isDirectory()) {
        if (SKIP_SCAN_DIRS.has(top)) continue
        walk(full)
      } else if (entry.isFile() && extRe.test(entry.name)) {
        out.push({ relPath: rel, url: toRoleUrl(full) })
      }
    }
  }

  walk(roleDir)
  return out.sort((a, b) => a.relPath.localeCompare(b.relPath))
}

export function importOwnedRoleAssetFromFile(
  roleId: string,
  sourceAbsPath: string,
  kind: 'image' | 'audio',
  subDir?: string,
  dataRoot = getDataRoot(),
): RoleOwnedAssetEntry {
  const found = findOwnedCard(roleId, dataRoot)
  const roleDir = path.dirname(found.file)
  if (!fs.existsSync(sourceAbsPath) || !fs.statSync(sourceAbsPath).isFile()) {
    throw new Error('所选素材文件不存在')
  }
  const ext = path.extname(sourceAbsPath).toLowerCase()
  const extRe = kind === 'image' ? IMAGE_ASSET_EXT_RE : AUDIO_ASSET_EXT_RE
  if (!extRe.test(ext)) {
    throw new Error(
      kind === 'image'
        ? '仅支持导入 png / webp / jpg 图片文件'
        : '仅支持导入 wav / mp3 / ogg / flac 音频样本',
    )
  }

  const cleanSubDir = (subDir?.trim() || (kind === 'image' ? 'sprites/patches' : 'voice/emotions'))
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => sanitizeFolderName(seg))
    .filter(Boolean)
    .join('/')
  const targetDir = path.resolve(roleDir, cleanSubDir || (kind === 'image' ? 'sprites' : 'voice'))
  const relDirCheck = path.relative(roleDir, targetDir)
  if (relDirCheck.startsWith('..') || path.isAbsolute(relDirCheck)) {
    throw new Error('目标子目录不能越出角色目录')
  }
  fs.mkdirSync(targetDir, { recursive: true })

  const rawStem = path.basename(sourceAbsPath, ext)
  const safeStem = sanitizeFolderName(rawStem) || (kind === 'image' ? 'patch' : 'sample')
  let fileName = `${safeStem}${ext}`
  let destAbs = path.join(targetDir, fileName)
  let seq = 2
  while (fs.existsSync(destAbs) && path.resolve(destAbs) !== path.resolve(sourceAbsPath)) {
    fileName = `${safeStem}-${seq}${ext}`
    destAbs = path.join(targetDir, fileName)
    seq++
  }

  if (path.resolve(destAbs) !== path.resolve(sourceAbsPath)) {
    fs.copyFileSync(sourceAbsPath, destAbs)
  }
  const relPath = path.relative(roleDir, destAbs).replace(/\\/g, '/')
  return { relPath, url: toRoleUrl(destAbs) }
}
