import { randomUUID } from 'node:crypto'
import type { RoleCardEntry, RoleMode, RoleSeedMemory } from '@shared/types'
import { getDataRoot } from '../infra/paths'
import { insertMemoryRow, invalidateRoleDirCache } from '../memory/db'
import { getOwnedRoleCard, getRoleCard, listRoleTemplatesDetailed } from './cardLoader'
import { allocateRoleFolder, allocateUniqueRoleId, materializeRole } from './store'

function seedInitialMemories(roleId: string, seeds: readonly RoleSeedMemory[] | undefined): void {
  if (!seeds || seeds.length === 0) return
  const now = Date.now()
  seeds.forEach((seed, idx) => {
    const text = seed.text.trim()
    if (!text) return
    insertMemoryRow(roleId, {
      id: `seed_${randomUUID()}`,
      role_id: roleId,
      kind: seed.kind === 'episode' ? 'episode' : 'fact',
      text,
      entity: seed.entity ?? 'character',
      confidence: 1,
      source: 'character_statement',
      state: 'active',
      importance: seed.importance ?? 7,
      happened_at: seed.kind === 'episode' ? now + idx : null,
      created_at: now + idx,
      confirmed_at: now + idx,
      source_from: null,
      source_to: null,
      supersedes: null,
      pinned: 1,
      reinforce: 1,
      embedding: null,
      valid_from: new Date(now + idx).toISOString(),
      invalid_at: null,
      due_at: null,
      frozen_at: null,
      evidence: null,
    })
  })
}

/** 从模组模板或已有角色实例化独立角色目录（独立 ID、独立记忆库与资产副本） */
export function createRoleCopy(
  roleId: string,
  customName?: string,
  mode?: RoleMode,
  dataRoot = getDataRoot(),
): RoleCardEntry {
  const source =
    listRoleTemplatesDetailed().find((item) => item.entry.id === roleId)?.entry ?? getRoleCard(roleId)
  if (!source) throw new Error('找不到要实例化的角色模板')

  const defaultBase = source.builtin
    ? (source.displayName ?? source.name)
    : `${source.displayName ?? source.name}（副本）`
  const name = allocateRoleFolder(dataRoot, (customName?.trim() || defaultBase).trim().slice(0, 64))
  const newRoleId = allocateUniqueRoleId(dataRoot, source.id)

  materializeRole(
    dataRoot,
    source.rootPath,
    name,
    {
      id: source.id,
      folder: source.folderName,
      version: null,
    },
    { roleId: newRoleId, ...(mode ? { mode } : {}) },
  )
  invalidateRoleDirCache()

  const created = getOwnedRoleCard(newRoleId, dataRoot) ?? getRoleCard(newRoleId)
  if (!created) throw new Error('角色实例创建后无法读取，请检查角色目录')
  seedInitialMemories(created.id, created.seedMemories)
  return created
}
