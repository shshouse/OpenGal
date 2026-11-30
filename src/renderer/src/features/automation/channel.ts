import { extractAssistantDisplayText } from '@shared/dialogue/protocol'
import { isRoleRunning } from '@shared/role/runtime'
import { useChatStore } from '@/features/chat/chatStore'
import { useLogsStore } from '@/features/logs/logsStore'
import { pipelineBus } from '@/features/pipeline/pipelineBus'
import { useRoleRuntimeStore } from '@/features/role/roleRuntimeStore'
import { useRoleStore } from '@/features/role/roleStore'
import { isSpeaking } from '@/features/speech/uiHandlers'

async function handleCommand(
  id: string,
  kind: string,
  payload?: Record<string, unknown>,
): Promise<void> {
  if (kind === 'say') {
    const text = typeof payload?.text === 'string' ? payload.text.trim() : ''
    if (!text) {
      window.opengal.automation.reply(id, false, undefined, 'text 不能为空')
      return
    }
    // 与界面发送保持一致：先落用户消息、置为发送中，再触发管线
    const chat = useChatStore.getState()
    chat.appendUser(text)
    chat.setSending(true)
    const activeId = useRoleStore.getState().activeId
    if (activeId && !isRoleRunning(useRoleRuntimeStore.getState().byId, activeId)) {
      const started = await window.opengal.runtime.setRunning(activeId, true).catch(() => null)
      if (started?.success && started.data) {
        useRoleRuntimeStore.getState().hydrateSnapshot(started.data)
      }
      await window.opengal.runtime.focus(activeId).catch(() => null)
    }
    pipelineBus.emit('user:input', { text, source: 'user' })
    window.opengal.automation.reply(id, true, { accepted: true })
    return
  }

  if (kind === 'state') {
    const chat = useChatStore.getState()
    const roles = useRoleStore.getState().list
    const messages = chat.messages.slice(-40).map((message) => ({
      id: message.dbId ?? null,
      role: message.role,
      text:
        typeof message.content === 'string'
          ? extractAssistantDisplayText(message.content)
          : message.content
              .filter((part) => part.type === 'text')
              .map((part) => part.text)
              .join(' '),
      ts: message.ts ?? null,
      translation: 'translation' in message ? (message.translation ?? null) : null,
    }))
    window.opengal.automation.reply(id, true, {
      activeRoleId: useRoleStore.getState().activeId,
      roles: roles.map((item) => ({ id: item.id, name: item.displayName || item.name })),
      speaking: isSpeaking(),
      sending: chat.isSending,
      error: chat.error,
      running: Object.entries(useRoleRuntimeStore.getState().byId)
        .filter(([, running]) => running)
        .map(([roleId]) => roleId),
      // 渲染进程本地日志主进程看不到，调试时随状态一起返回
      logs: useLogsStore
        .getState()
        .entries.slice(-80)
        .map((entry) => ({ level: entry.level, source: entry.source, message: entry.message })),
      messages,
    })
    return
  }

  window.opengal.automation.reply(id, false, undefined, `未知命令: ${kind}`)
}

/**
 * 自动化通道：让外部脚本直接驱动应用，而不是截图 + 模拟点击。
 * 只在主进程开了 OPENGAL_AUTOMATION=1 时才会收到命令。
 */
export function installAutomationChannel(): () => void {
  // 相伴窗没有主管线，自动化命令统一交给主窗口处理
  if (window.location.hash === '#mate') return () => {}
  return window.opengal.automation.onCommand((id, kind, payload) => {
    void handleCommand(id, kind, payload).catch((err: unknown) => {
      window.opengal.automation.reply(
        id,
        false,
        undefined,
        err instanceof Error ? err.message : String(err),
      )
    })
  })
}
