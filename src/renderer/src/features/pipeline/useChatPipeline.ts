import { useCallback } from 'react'
import { useChatStore } from '@/features/chat/chatStore'
import { useLogsStore } from '@/features/logs/logsStore'
import { pipelineBus } from './pipelineBus'

export function useChatPipeline() {
  const replaceError = useChatStore((s) => s.replaceError)
  const setSending = useChatStore((s) => s.setSending)

  return useCallback(
    function send(userContent: string, images?: string[], systemPrompt?: string): void {
      const trimmed = userContent.trim()
      if (!trimmed && (!images || images.length === 0) && !systemPrompt) return
      replaceError(null)
      setSending(true)
      useLogsStore
        .getState()
        .appendLocal(
          'info',
          'chat',
          `用户输入: ${trimmed.slice(0, 200)}${images && images.length > 0 ? ` [图片×${images.length}]` : ''}`,
        )
      pipelineBus.emit('user:input', {
        text: trimmed,
        ...(images && images.length > 0 ? { images } : {}),
        source: 'user',
        ...(systemPrompt ? { systemPrompt } : {}),
      })
    },
    [replaceError, setSending],
  )
}
