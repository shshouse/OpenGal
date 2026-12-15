import type { ToolDefinition } from '@shared/types'
import { logBus } from '../infra/logBus'
import { getErrorMessage } from '@shared/app/errors'

export type ToolHandler = (args: Record<string, unknown>) => Promise<string>
export type ToolScope = 'companion' | 'workshop'

interface ToolEntry {
  def: ToolDefinition
  handle: ToolHandler
  scope: ToolScope
}

const tools = new Map<string, ToolEntry>()

export function registerTool(
  def: ToolDefinition,
  handler: ToolHandler,
  scope: ToolScope = 'companion',
): void {
  tools.set(def.function.name, { def, handle: handler, scope })
}

export function unregisterTool(name: string): void {
  tools.delete(name)
}

export function getToolDefinitions(scope: 'companion' | 'all' = 'companion'): ToolDefinition[] {
  const entries = Array.from(tools.values())
  if (scope === 'all') return entries.map((entry) => entry.def)
  return entries.filter((entry) => entry.scope === 'companion').map((entry) => entry.def)
}

export async function executeTool(
  name: string,
  argsJson: string,
): Promise<{ ok: true; result: string } | { ok: false; error: string }> {
  const entry = tools.get(name)
  if (!entry) return { ok: false, error: `Unknown tool: ${name}` }
  let args: Record<string, unknown>
  try {
    args = JSON.parse(argsJson) as Record<string, unknown>
  } catch (err) {
    return { ok: false, error: `Invalid tool args JSON: ${getErrorMessage(err)}` }
  }
  try {
    const result = await entry.handle(args)
    logBus.info('tools', `执行 ${name} 成功`, result.slice(0, 1500))
    return { ok: true, result }
  } catch (err) {
    const msg = getErrorMessage(err)
    logBus.error('tools', `执行 ${name} 失败: ${msg}`)
    return { ok: false, error: msg }
  }
}
