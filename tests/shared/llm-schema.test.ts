import { describe, expect, it } from 'vitest'
import { llmRequestSchema } from '../../src/shared/app/schemas'

describe('LLM 请求 schema', () => {
  // 回归：动态上下文块用 contextTag:'state'，schema 漏掉它会导致每次请求都被判为非法
  it('接受 state 上下文标签', () => {
    const parsed = llmRequestSchema.safeParse({
      messages: [{ role: 'system', content: '【你此刻的皮套】', contextTag: 'state' }],
    })
    expect(parsed.success).toBe(true)
  })

  it('拒绝未知的上下文标签', () => {
    const parsed = llmRequestSchema.safeParse({
      messages: [{ role: 'system', content: 'x', contextTag: 'unknown' }],
    })
    expect(parsed.success).toBe(false)
  })
})
