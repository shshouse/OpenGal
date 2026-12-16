import { beforeEach, describe, expect, it, vi } from 'vitest'

const history = {
  archiveRange: vi.fn(),
  clear: vi.fn(),
}

;(globalThis as unknown as { window: unknown }).window = {
  opengal: { chatHistory: history },
}

import { useChatStore } from '../../src/renderer/src/features/chat/chatStore'

function resetStore(): void {
  useChatStore.setState({
    sessionId: 'c-test',
    messages: [],
    persistError: null,
    isSending: false,
    error: null,
    streamingSegments: [],
  })
}

describe('chat archive & clear boundary (single-owner main persistence)', () => {
  beforeEach(() => {
    history.archiveRange.mockReset().mockResolvedValue({ success: true, data: 2 })
    history.clear.mockReset().mockResolvedValue({ success: true, data: 3 })
    resetStore()
  })

  it('缺少数据库 ID 时保持本地消息不变', async () => {
    useChatStore.setState({
      messages: [
        { role: 'user', content: 'a', userText: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'user', content: 'c', userText: 'c' },
      ],
    })
    history.archiveRange.mockClear()

    await useChatStore.getState().archiveFront(2)

    expect(useChatStore.getState().messages).toHaveLength(3)
    expect(history.archiveRange).not.toHaveBeenCalled()
  })

  it('清空会话时直接调用主进程 chatHistory.clear 而非全表覆盖', async () => {
    useChatStore.setState({
      messages: [{ role: 'user', content: 'a', userText: 'a', dbId: 1 }],
    })
    useChatStore.getState().clear()
    expect(useChatStore.getState().messages).toHaveLength(0)
    expect(history.clear).toHaveBeenCalledWith('c-test')
  })

  it('主进程 clear 异常时写入 persistError', async () => {
    history.clear.mockRejectedValue(new Error('disk locked'))
    useChatStore.getState().clear()
    await vi.waitFor(() => {
      expect(useChatStore.getState().persistError).toContain('disk locked')
    })
  })
})
