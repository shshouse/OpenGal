/** 自动化通道：主进程 → 渲染进程的命令与回执，通道名单独放这里避免两边写错。 */
export const AUTOMATION_COMMAND = 'automation:command'
export const AUTOMATION_RESULT = 'automation:result'

export interface AutomationCommand {
  id: string
  kind: 'say' | 'state'
  payload?: Record<string, unknown>
}
