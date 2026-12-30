import type { ToolDefinition } from '@shared/types'
import { resolveRolePermissions } from '@shared/app/permissions'
import { getErrorMessage } from '@shared/app/errors'
import { readConfig } from '../config/store'
import { logBus } from '../infra/logBus'
import type { ToolExecutionContext, ToolPermissionBinding } from './defineTool'

export type { ToolPermissionBinding }

export type ToolHandler = (
  args: Record<string, unknown>,
  context?: ToolExecutionContext,
) => Promise<string>

interface ToolEntry {
  def: ToolDefinition
  handle: ToolHandler
  binding?: ToolPermissionBinding
}

const tools = new Map<string, ToolEntry>()

export function registerTool(
  def: ToolDefinition,
  handler: ToolHandler,
  binding?: ToolPermissionBinding,
): void {
  tools.set(def.function.name, { def, handle: handler, binding })
}

export function unregisterTool(name: string): void {
  tools.delete(name)
}

export function getToolDefinitions(
  _scope?: 'companion' | 'all',
  filter?: { roleId?: string | null; multimodal?: boolean },
): ToolDefinition[] {
  const entries = Array.from(tools.values())
  if (!filter) {
    return entries.map((entry) => entry.def)
  }
  const cfg = readConfig()
  const perms = resolveRolePermissions(cfg.permissions, filter.roleId ?? cfg.activeRoleId)
  return entries
    .filter((entry) => {
      if (!entry.binding) return true
      if (!perms[entry.binding.permission]) return false
      if (entry.binding.requiresVision && filter.multimodal === false) return false
      return true
    })
    .map((entry) => entry.def)
}

export async function executeTool(
  name: string,
  argsJson: string,
  context?: ToolExecutionContext,
): Promise<{ ok: true; result: string } | { ok: false; error: string }> {
  const entry = tools.get(name)
  if (!entry) return { ok: false, error: `Unknown tool: ${name}` }
  if (entry.binding) {
    const cfg = readConfig()
    const targetRoleId = context?.roleId ?? cfg.activeRoleId
    const perms = resolveRolePermissions(cfg.permissions, targetRoleId)
    if (!perms[entry.binding.permission]) {
      return { ok: false, error: '当前角色未开启该项工具权限' }
    }
  }
  let args: Record<string, unknown>
  try {
    args = JSON.parse(argsJson) as Record<string, unknown>
  } catch (err) {
    return { ok: false, error: `Invalid tool args JSON: ${getErrorMessage(err)}` }
  }
  try {
    const result = await entry.handle(args, context)
    logBus.info('tools', `执行 ${name} 成功`, result.slice(0, 1500))
    return { ok: true, result }
  } catch (err) {
    const msg = getErrorMessage(err)
    logBus.error('tools', `执行 ${name} 失败: ${msg}`)
    return { ok: false, error: msg }
  }
}
