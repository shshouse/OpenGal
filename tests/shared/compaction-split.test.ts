import { describe, expect, it } from 'vitest'
import {
  buildChunkSummaryPrompt,
  estimateChatMessageTokens,
  planBlockCompaction,
  splitCompactionChunk,
} from '@shared/dialogue/cacheContext'
import type { ChatMessage } from '@shared/types'

describe('分块压缩切片与校准规划', () => {
  it('按 token 上限切分连续块，单条超长消息独立成块', () => {
    const messages: ChatMessage[] = [
      { role: 'user', content: '一二三四五六七八九十', dbId: 1, ts: 100 },
      { role: 'assistant', content: '一二三四五六七八九十', dbId: 2, ts: 200 },
      { role: 'user', content: '长'.repeat(80), dbId: 3, ts: 300 },
      { role: 'assistant', content: '短回复', dbId: 4, ts: 400 },
    ]
    const pieces = splitCompactionChunk(messages, 70, 1)
    expect(pieces).toHaveLength(3)
    expect(pieces[0]!.map((m) => m.dbId)).toEqual([1, 2])
    expect(pieces[1]!.map((m) => m.dbId)).toEqual([3])
    expect(pieces[2]!.map((m) => m.dbId)).toEqual([4])
    expect(buildChunkSummaryPrompt(pieces[0]!)[1]?.content).toContain('对方: 一二三四五六七八九十')
  })

  it('分段起点绝不落在 tool 消息上，连续 tool 消息并入前一段', () => {
    const messages: ChatMessage[] = [
      { role: 'user', content: '帮我查一下今天日程和天气情况吧', dbId: 1, ts: 100 },
      { role: 'assistant', content: '好的我查一下', dbId: 2, ts: 200 },
      { role: 'tool', tool_call_id: 'c1', name: 'web_search', content: '结果一'.repeat(20), dbId: 3, ts: 300 },
      { role: 'tool', tool_call_id: 'c2', name: 'recall_memory', content: '结果二'.repeat(20), dbId: 4, ts: 400 },
      { role: 'assistant', content: '查到了，明天晴天', dbId: 5, ts: 500 },
    ]
    const cap = estimateChatMessageTokens(messages[0]!) + estimateChatMessageTokens(messages[1]!) + 5
    const pieces = splitCompactionChunk(messages, cap, 1)
    expect(pieces).toHaveLength(2)
    expect(pieces[0]!.map((m) => m.dbId)).toEqual([1, 2, 3, 4])
    expect(pieces[1]!.map((m) => m.dbId)).toEqual([5])
    for (let i = 1; i < pieces.length; i++) {
      expect(pieces[i]![0]?.role).not.toBe('tool')
    }
  })

  it('校准系数同时影响 planBlockCompaction 与 splitCompactionChunk 预算判定', () => {
    const messages: ChatMessage[] = Array.from({ length: 24 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: '测试消息内容足够长用来触发归档规划'.repeat(4),
      dbId: i + 1,
      ts: 1000 + i * 100,
    }))
    const noCompact = planBlockCompaction({
      history: messages,
      turnBudget: 4_000,
      staticPrefixTokens: 100,
      calibration: 0.25,
    })
    expect(noCompact).toBeNull()

    const compact = planBlockCompaction({
      history: messages,
      turnBudget: 4_000,
      staticPrefixTokens: 100,
      calibration: 1.5,
    })
    expect(compact).not.toBeNull()
    const uncalibratedPieces = splitCompactionChunk(compact!.chunkToSummarize, 2_000, 0.3)
    const calibratedPieces = splitCompactionChunk(compact!.chunkToSummarize, 2_000, 1.5)
    expect(uncalibratedPieces).toHaveLength(1)
    expect(calibratedPieces.length).toBeGreaterThan(1)
  })
})
