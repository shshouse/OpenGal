import { describe, expect, it } from 'vitest'
import { assembleBlock } from '../../src/main/services/memory/recall/recall'
import type { Memory } from '../../src/main/services/memory/model/model'

const NOW = Date.UTC(2026, 10, 27, 12, 0)

function memory(over: Partial<Memory> = {}): Memory {
  return {
    id: 'm1',
    roleId: 'c1',
    kind: 'fact',
    episodeKind: null,
    text: '用户在杭州做后端',
    entity: 'user',
    subject: '用户',
    attribute: '工作',
    value: '后端',
    negated: false,
    importance: 6,
    source: 'user_statement',
    state: 'active',
    happenedAt: null,
    dueAt: null,
    validFrom: new Date(NOW).toISOString(),
    invalidAt: null,
    confirmedAt: NOW,
    evidence: { reinforce: 0, negate: 0 },
    pinned: false,
    frozen: false,
    embedding: null,
    createdAt: NOW,
    ...over,
  }
}

const relevanceByText = (map: Record<string, number>) => (item: Memory): number => map[item.id] ?? 0

function sample() {
  return [
    memory({ id: 'strong', text: '用户在杭州做后端', attribute: '工作', value: '后端' }),
    memory({ id: 'weak1', text: '用户养了一只橘猫叫年糕', attribute: '猫', value: '年糕' }),
    memory({ id: 'weak2', text: '用户不吃香菜', attribute: '饮食', value: '香菜' }),
    memory({
      id: 'promise',
      kind: 'episode',
      episodeKind: 'promise',
      entity: 'relationship',
      subject: null,
      attribute: null,
      value: null,
      text: '下周三一起吃火锅',
      dueAt: '2026-12-02T00:00:00.000Z',
    }),
  ]
}

describe('混合简报', () => {
  it('强相关才陈述，弱相关压成可查主题', () => {
    const relevance = relevanceByText({ strong: 0.8, weak1: 0.1, weak2: 0.05, promise: 0 })
    const block = assembleBlock(sample(), '聊聊工作', {
      charCap: 900,
      now: NOW,
      relevance,
      briefMode: 'hybrid',
    }) ?? ''

    expect(block).toContain('用户在杭州做后端')
    expect(block).not.toContain('年糕')
    expect(block).not.toContain('香菜')
    expect(block).toContain('可以细查的主题：')
    expect(block).toContain('猫')
    expect(block).toContain('饮食')
  })

  it('约定不参与压缩，即使相关性为零也要陈述', () => {
    const relevance = relevanceByText({ strong: 0.9, weak1: 0, weak2: 0, promise: 0 })
    const block = assembleBlock(sample(), '随便聊聊', {
      charCap: 900,
      now: NOW,
      relevance,
      briefMode: 'hybrid',
    }) ?? ''

    expect(block).toContain('下周三一起吃火锅')
  })

  it('全部弱相关时仍给出主题索引，而不是返回空', () => {
    const relevance = relevanceByText({ strong: 0.1, weak1: 0.1, weak2: 0.1, promise: 0 })
    const block = assembleBlock(sample(), '嗯', {
      charCap: 900,
      now: NOW,
      relevance,
      briefMode: 'hybrid',
    }) ?? ''

    expect(block).toContain('可以细查的主题：')
    expect(block).not.toContain('用户在杭州做后端')
  })

  it('默认 full 模式行为不变', () => {
    const relevance = relevanceByText({ strong: 0.8, weak1: 0.1, weak2: 0.05, promise: 0.1 })
    const block = assembleBlock(sample(), '聊聊工作', {
      charCap: 900,
      now: NOW,
      relevance,
    }) ?? ''

    expect(block).toContain('年糕')
    expect(block).toContain('香菜')
    expect(block).not.toContain('可以细查的主题')
  })
})
