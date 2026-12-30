import { z } from 'zod'
import type { RolePermissionKey, ToolDefinition } from '@shared/types'

type ToolSchema = z.ZodObject<z.ZodRawShape>

export interface ToolExecutionContext {
  roleId?: string
}

export interface ToolPermissionBinding {
  permission: RolePermissionKey
  requiresVision?: boolean
}

export interface ToolSpec<S extends ToolSchema> {
  name: string
  description: string
  schema: S
  permission?: RolePermissionKey
  requiresVision?: boolean
}

export interface DefinedTool {
  def: ToolDefinition
  handle: (args: Record<string, unknown>, context?: ToolExecutionContext) => Promise<string>
  binding?: ToolPermissionBinding
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('；')
}

export function defineTool<S extends ToolSchema>(
  spec: ToolSpec<S>,
  run: (args: z.infer<S>, context?: ToolExecutionContext) => Promise<string>,
): DefinedTool {
  const json = z.toJSONSchema(spec.schema, { io: 'input' }) as Record<string, unknown>
  const { $schema: _draft, ...parameters } = json
  return {
    def: {
      type: 'function',
      function: {
        name: spec.name,
        description: spec.description,
        parameters: { ...parameters, type: 'object' },
      },
    },
    handle: async (args, context) => {
      const parsed = spec.schema.safeParse(args)
      if (!parsed.success) throw new Error(`参数不合法（${formatIssues(parsed.error)}）`)
      return run(parsed.data, context)
    },
    ...(spec.permission
      ? {
          binding: {
            permission: spec.permission,
            ...(spec.requiresVision ? { requiresVision: true } : {}),
          },
        }
      : {}),
  }
}
