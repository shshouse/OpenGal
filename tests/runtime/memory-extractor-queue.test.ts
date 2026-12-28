import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  resolvers: [] as Array<(content: string) => void>,
  calls: [] as string[],
  applied: 0,
}))

vi.mock('../../src/main/services/config/store', () => ({
  readConfig: () => ({
    llm: { apiKey: 'k', baseURL: 'https://example.com', modelName: 'test-model' },
    memory: { injectCharCap: 8000, batchTurns: 2, idleMinutes: 1, fallbackHours: 12, briefMode: 'hybrid' },
  }),
}))

vi.mock('../../src/main/services/llm/client', () => ({
  callLLM: vi.fn(async (req: { messages: Array<{ content: string }> }) => {
    state.calls.push(String(req.messages[1]?.content ?? ''))
    const content = await new Promise<string>((resolve) => {
      state.resolvers.push(resolve)
    })
    return { content }
  }),
}))

vi.mock('../../src/main/services/memory', () => ({
  loadFacts: vi.fn(async () => []),
  applyCandidates: vi.fn(async () => {
    state.applied++
    return { insertedFacts: 0, refreshedFacts: 0, insertedStories: 0, refreshedStories: 0 }
  }),
  advanceCursor: vi.fn(async () => undefined),
  pendingFromArchive: vi.fn(async () => ({ cursor: 0, entries: [] })),
}))

import {
  flushRoleMemoryExtraction,
  recordRoleDialogueForMemory,
} from '../../src/main/services/runtime/roleMemoryExtractor'

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

describe('记忆提取并发防跳批', () => {
  beforeEach(() => {
    state.resolvers = []
    state.calls = []
    state.applied = 0
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('提取进行中再次凑满一批时，当前轮完成后立即补提下一批', async () => {
    const roleId = 'role-pending-batch'
    recordRoleDialogueForMemory(roleId, [
      { role: 'user', text: '第一句', at: 1000 },
      { role: 'user', text: '第二句', at: 2000 },
    ])
    await flushMicrotasks()
    expect(state.calls).toHaveLength(1)

    recordRoleDialogueForMemory(roleId, [
      { role: 'user', text: '第三句', at: 3000 },
      { role: 'user', text: '第四句', at: 4000 },
    ])
    await flushMicrotasks()
    expect(state.calls).toHaveLength(1)

    state.resolvers.shift()!('{"facts":[],"stories":[]}')
    await flushMicrotasks()
    expect(state.calls).toHaveLength(2)
    expect(state.calls[1]).toContain('第三句')
    expect(state.calls[1]).toContain('第四句')

    state.resolvers.shift()!('{"facts":[],"stories":[]}')
    await flushMicrotasks()
  })

  it('提取进行中收到不足一批的新消息时，结束后自动重挂空闲计时器', async () => {
    const roleId = 'role-rearm-idle'
    recordRoleDialogueForMemory(roleId, [
      { role: 'user', text: '批次A-1', at: 1000 },
      { role: 'user', text: '批次A-2', at: 2000 },
    ])
    await flushMicrotasks()
    expect(state.calls).toHaveLength(1)

    recordRoleDialogueForMemory(roleId, [{ role: 'user', text: '零散消息', at: 3000 }])
    await flushRoleMemoryExtraction(roleId)
    expect(state.calls).toHaveLength(1)

    state.resolvers.shift()!('{"facts":[],"stories":[]}')
    await flushMicrotasks()
    expect(state.calls).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(60_000)
    await flushMicrotasks()
    expect(state.calls).toHaveLength(2)
    expect(state.calls[1]).toContain('零散消息')

    state.resolvers.shift()!('{"facts":[],"stories":[]}')
    await flushMicrotasks()
  })
})
