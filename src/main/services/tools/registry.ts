import type { ToolDefinition } from '@shared/types'
import { logBus } from '../infra/logBus'
import { getErrorMessage } from '@shared/app/errors'
import type { ToolExecutionContext } from './defineTool'

export type ToolHandler = (
  args: Record<string, unknown>,
  context?: ToolExecutionContext,
) => Promise<string>

interface ToolEntry {
  def: ToolDefinition
  handle: ToolHandler
}

const tools = new Map<string, ToolEntry>()

export function registerTool(def: ToolDefinition, handler: ToolHandler): void {
  tools.set(def.function.name, { def, handle: handler })
}

export function unregisterTool(name: string): void {
  tools.delete(name)
}

export function getToolDefinitions(_scope?: 'companion' | 'all'): ToolDefinition[] {
  return Array.from(tools.values()).map((entry) => entry.def)
}

export async function executeTool(
  name: string,
  argsJson: string,
  context?: ToolExecutionContext,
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
    const result = await entry.handle(args, context)
    logBus.info('tools', `执行 ${name} 成功`, result.slice(0, 1500))
    return { ok: true, result }
  } catch (err) {
    const msg = getErrorMessage(err)
    logBus.error('tools', `执行 ${name} 失败: ${msg}`)
    return { ok: false, error: msg }
  }
}
