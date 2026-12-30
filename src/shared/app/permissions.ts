import type { LLMConfig, LLMPreset } from './config'

export type RolePermissionKey =
  | 'screenCapture'
  | 'screenWatch'
  | 'witness'
  | 'foregroundWindow'
  | 'fileSearch'
  | 'webAccess'
  | 'roleActions'
  | 'mcpPlugins'

export const ROLE_PERMISSION_KEYS: readonly RolePermissionKey[] = [
  'screenCapture',
  'screenWatch',
  'witness',
  'foregroundWindow',
  'fileSearch',
  'webAccess',
  'roleActions',
  'mcpPlugins',
]

export type RolePermissionFlags = Record<RolePermissionKey, boolean>

export interface PermissionsConfig {
  defaults: RolePermissionFlags
  byRole: Record<string, Partial<RolePermissionFlags>>
}

export const DEFAULT_PERMISSION_FLAGS: RolePermissionFlags = {
  screenCapture: true,
  screenWatch: false,
  witness: false,
  foregroundWindow: true,
  fileSearch: true,
  webAccess: true,
  roleActions: true,
  mcpPlugins: true,
}

export function createDefaultPermissionsConfig(): PermissionsConfig {
  return {
    defaults: { ...DEFAULT_PERMISSION_FLAGS },
    byRole: {},
  }
}

export function normalizePermissionsConfig(
  raw: unknown,
  legacy?: { screenWatch?: boolean; witnessEnabled?: boolean },
): PermissionsConfig {
  const defaults: RolePermissionFlags = {
    ...DEFAULT_PERMISSION_FLAGS,
    ...(typeof legacy?.screenWatch === 'boolean' ? { screenWatch: legacy.screenWatch } : {}),
    ...(typeof legacy?.witnessEnabled === 'boolean' ? { witness: legacy.witnessEnabled } : {}),
  }
  const byRole: Record<string, Partial<RolePermissionFlags>> = {}

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { defaults, byRole }
  }

  const obj = raw as {
    defaults?: unknown
    byRole?: unknown
  }

  if (obj.defaults && typeof obj.defaults === 'object' && !Array.isArray(obj.defaults)) {
    const rawDefaults = obj.defaults as Record<string, unknown>
    for (const key of ROLE_PERMISSION_KEYS) {
      if (typeof rawDefaults[key] === 'boolean') {
        defaults[key] = rawDefaults[key]
      }
    }
  }

  if (obj.byRole && typeof obj.byRole === 'object' && !Array.isArray(obj.byRole)) {
    const rawByRole = obj.byRole as Record<string, unknown>
    for (const [roleId, entry] of Object.entries(rawByRole)) {
      const cleanId = roleId.trim()
      if (!cleanId || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const rawEntry = entry as Record<string, unknown>
      const cleaned: Partial<RolePermissionFlags> = {}
      let count = 0
      for (const key of ROLE_PERMISSION_KEYS) {
        if (typeof rawEntry[key] === 'boolean') {
          cleaned[key] = rawEntry[key]
          count += 1
        }
      }
      if (count > 0) {
        byRole[cleanId] = cleaned
      }
    }
  }

  return { defaults, byRole }
}

export function resolveRolePermissions(
  permissions: PermissionsConfig | undefined,
  roleId?: string | null,
): RolePermissionFlags {
  const base = permissions?.defaults ?? DEFAULT_PERMISSION_FLAGS
  const overrides = roleId ? permissions?.byRole[roleId] : undefined
  if (!overrides) return { ...base }
  const out: RolePermissionFlags = { ...base }
  for (const key of ROLE_PERMISSION_KEYS) {
    if (typeof overrides[key] === 'boolean') {
      out[key] = overrides[key]
    }
  }
  return out
}

export function countRolePermissionOverrides(
  permissions: PermissionsConfig | undefined,
  roleId: string,
): number {
  const overrides = permissions?.byRole[roleId]
  if (!overrides) return 0
  let count = 0
  for (const key of ROLE_PERMISSION_KEYS) {
    if (typeof overrides[key] === 'boolean') count += 1
  }
  return count
}

export function patchRolePermissionOverride(
  permissions: PermissionsConfig,
  roleId: string,
  key: RolePermissionKey,
  value: boolean | 'inherit',
): PermissionsConfig {
  const cleanId = roleId.trim()
  if (!cleanId) return permissions
  const nextByRole: Record<string, Partial<RolePermissionFlags>> = { ...permissions.byRole }
  const current: Partial<RolePermissionFlags> = { ...(nextByRole[cleanId] ?? {}) }

  if (value === 'inherit') {
    delete current[key]
  } else {
    current[key] = value
  }

  if (Object.keys(current).length === 0) {
    delete nextByRole[cleanId]
  } else {
    nextByRole[cleanId] = current
  }

  return {
    defaults: { ...permissions.defaults },
    byRole: nextByRole,
  }
}

export function clearRolePermissionOverrides(
  permissions: PermissionsConfig,
  roleId: string,
): PermissionsConfig {
  const cleanId = roleId.trim()
  if (!cleanId || !permissions.byRole[cleanId]) return permissions
  const nextByRole = { ...permissions.byRole }
  delete nextByRole[cleanId]
  return {
    defaults: { ...permissions.defaults },
    byRole: nextByRole,
  }
}

export function hasAnyEffectivePermission(
  permissions: PermissionsConfig | undefined,
  key: RolePermissionKey,
  roleIds: readonly string[],
): boolean {
  for (const id of roleIds) {
    if (id && resolveRolePermissions(permissions, id)[key]) return true
  }
  return false
}

const LEGACY_DEEPSEEK_V41_FLASH_RE = /^deepseek-v4\.1-flash/i

export function migrateLegacyLlmMultimodal<T extends LLMConfig>(cfg: T, presetId?: string): T {
  if (cfg.multimodalSource === 'manual' || cfg.visionCheckedFor) return cfg
  const isLegacyV41 =
    presetId === 'builtin_deepseek_v41_flash' ||
    LEGACY_DEEPSEEK_V41_FLASH_RE.test(cfg.modelName.trim())
  if (isLegacyV41 && cfg.multimodal === false) {
    return { ...cfg, multimodal: true }
  }
  return cfg
}

export function migrateLegacyPresetMultimodal(presets: readonly LLMPreset[]): LLMPreset[] {
  return presets.map((p) => migrateLegacyLlmMultimodal(p, p.id))
}
