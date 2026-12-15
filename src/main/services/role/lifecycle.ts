import fs from 'node:fs'
import path from 'node:path'
import { writeZipArchive, type ZipInputEntry } from '../infra/zipArchive'
import { exportRoleDbSnapshot, invalidateRoleDirCache, sleepRoleDb } from '../memory/db'
import {
  findRoleFolderById,
  FORBIDDEN_MOD_FILE_EXTS,
  readRoleMeta,
  sanitizeFolderName,
} from './store'

const PURE_CARD_EXCLUDED_TOP = new Set([
  'memory.db',
  'memory.db-wal',
  'memory.db-shm',
  'attachments',
  'voices',
  'logs',
  'meta.json',
  'summary.json',
])

export function deleteOwnedRole(
  dataRoot: string,
  roleId: string,
  backupRoot?: string,
): boolean {
  const found = findRoleFolderById(dataRoot, roleId)
  if (!found) return false

  const dbPath = path.join(found.rootPath, 'memory.db')
  if (fs.existsSync(dbPath) && backupRoot) {
    const archiveFile = path.join(
      backupRoot,
      'deleted-roles',
      `${sanitizeFolderName(found.name)}-${Date.now()}.db`,
    )
    exportRoleDbSnapshot(roleId, archiveFile)
  }
  sleepRoleDb(roleId)
  fs.rmSync(found.rootPath, { recursive: true, force: true })
  invalidateRoleDirCache()
  return true
}

function copyDirectoryFiltered(srcDir: string, destDir: string): void {
  fs.mkdirSync(destDir, { recursive: true })
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name.endsWith('.db-wal') || entry.name.endsWith('.db-shm') || entry.name.endsWith('.bak')) {
      continue
    }
    const srcPath = path.join(srcDir, entry.name)
    const destPath = path.join(destDir, entry.name)
    if (entry.isDirectory()) {
      copyDirectoryFiltered(srcPath, destPath)
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath)
    }
  }
}

/** 导出完整可迁移角色文件夹：先合并清空 WAL，再完整复制整个单角色目录 */
export function exportOwnedRoleFolder(
  dataRoot: string,
  roleId: string,
  destinationParentDir: string,
): string {
  const found = findRoleFolderById(dataRoot, roleId)
  if (!found) throw new Error('未找到要导出的角色目录')

  sleepRoleDb(roleId)
  fs.mkdirSync(destinationParentDir, { recursive: true })
  const targetDir = path.join(destinationParentDir, found.name)
  if (fs.existsSync(targetDir)) {
    throw new Error(`目标位置已存在同名文件夹：${found.name}`)
  }
  copyDirectoryFiltered(found.rootPath, targetDir)
  const metaPath = path.join(targetDir, 'meta.json')
  const existingMeta = readRoleMeta(found.rootPath)
  const backupMeta = {
    ...(existingMeta ?? {
      roleId,
      templateId: roleId,
      templateFolder: found.name,
      templateVersion: null,
      displayName: found.name,
      createdAt: new Date().toISOString(),
    }),
    archiveType: 'role-instance-backup' as const,
  }
  fs.writeFileSync(metaPath, JSON.stringify(backupMeta, null, 2), 'utf-8')
  return targetDir
}

function collectZipEntries(
  baseDir: string,
  currentDir: string,
  out: ZipInputEntry[],
  opts: { pureCard: boolean },
): void {
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const absPath = path.join(currentDir, entry.name)
    const relPath = path.relative(baseDir, absPath).replace(/\\/g, '/')
    const topSegment = relPath.split('/')[0] ?? ''

    if (entry.name.endsWith('.db-wal') || entry.name.endsWith('.db-shm') || entry.name.endsWith('.bak')) {
      continue
    }

    if (opts.pureCard) {
      if (PURE_CARD_EXCLUDED_TOP.has(topSegment) || entry.name.endsWith('.db')) {
        continue
      }
      const ext = path.extname(entry.name).toLowerCase()
      if (entry.isFile() && FORBIDDEN_MOD_FILE_EXTS.has(ext)) {
        throw new Error(`导出角色卡被拦截：检测到不安全的权重或可执行文件 (${relPath})，本地语音模型仅允许使用 .onnx`)
      }
    }

    if (entry.isDirectory()) {
      collectZipEntries(baseDir, absPath, out, opts)
    } else if (entry.isFile()) {
      const stat = fs.statSync(absPath)
      out.push({
        zipPath: relPath,
        data: fs.readFileSync(absPath),
        mtime: stat.mtime,
      })
    }
  }
}

/** 导出可公开分享/上架 MikuMod 的纯净角色卡 (.zip)：根目录为 opengal.json，物理剔除全部私人数据库、聊天语音与附件 */
export function exportPureRoleCardZip(
  dataRoot: string,
  roleId: string,
  destinationZipFile: string,
): string {
  const found = findRoleFolderById(dataRoot, roleId)
  if (!found) throw new Error('未找到要导出的角色目录')

  const manifestFile = path.join(found.rootPath, 'opengal.json')
  if (!fs.existsSync(manifestFile)) {
    throw new Error('角色目录缺少 opengal.json 清单文件，无法导出为标准角色卡')
  }

  const entries: ZipInputEntry[] = []
  collectZipEntries(found.rootPath, found.rootPath, entries, { pureCard: true })
  writeZipArchive(entries, destinationZipFile)
  return destinationZipFile
}

/** 备份完整角色生命档案 (.zip)：含记忆库、全部对话原文、个人语音与资产，写入备份标记防止误上传至公开市场 */
export function exportOwnedRoleBackupZip(
  dataRoot: string,
  roleId: string,
  destinationZipFile: string,
): string {
  const found = findRoleFolderById(dataRoot, roleId)
  if (!found) throw new Error('未找到要备份的角色目录')

  sleepRoleDb(roleId)
  const entries: ZipInputEntry[] = []
  collectZipEntries(found.rootPath, found.rootPath, entries, { pureCard: false })

  const existingMeta = readRoleMeta(found.rootPath)
  const backupMeta = {
    ...(existingMeta ?? {
      roleId,
      templateId: roleId,
      templateFolder: found.name,
      templateVersion: null,
      displayName: found.name,
      createdAt: new Date().toISOString(),
    }),
    archiveType: 'role-instance-backup' as const,
  }
  const metaIndex = entries.findIndex((e) => e.zipPath === 'meta.json')
  const metaEntry: ZipInputEntry = {
    zipPath: 'meta.json',
    data: Buffer.from(JSON.stringify(backupMeta, null, 2), 'utf-8'),
  }
  if (metaIndex >= 0) entries[metaIndex] = metaEntry
  else entries.push(metaEntry)

  writeZipArchive(entries, destinationZipFile)
  return destinationZipFile
}
