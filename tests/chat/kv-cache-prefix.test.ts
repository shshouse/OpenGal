import { describe, expect, it } from 'vitest'
import {
  assembleChatTurnMessages,
  assembleLifeTickFromPrefix,
  buildFrozenPrefixMessages,
  planBlockCompaction,
} from '../../src/core/context/cacheContext'
import { buildSharedPrefixLifeTail } from '../../src/core/harness/lifeLoop'
import {
  MEMORY_EXTRACTION_SYSTEM_PROMPT,
  parseExtractedMemoryCandidates,
} from '../../src/core/memory/extractionPrompt'
import { createDefaultRoleState } from '../../src/core/role/types'
import { buildSystemPrompt } from '../../src/shared/role/prompt'
import type { ChatMessage, RoleCard } from '../../src/shared/types'

const sampleCard: RoleCard = {
  id: 'kaltsit',
  name: '凯尔希',
  displayName: '凯尔希',
  language: 'ja',
  windowMode: 'mate',
  performance: { mode: 'sprite', sprite: { spriteDir: 'sprites', defaultSprite: 'idle.png' } },
  resources: {
    expressions: ['neutral', 'worried', 'thinking'],
    motions: ['Idle', 'nod'],
    motionLabels: { nod: '微微颔首' },
  },
  examples: [
    { user: '准备好了吗', assistant: '各位，迎击体制。' },
    { user: '接下来做什么', assistant: '你专心制定战术。' },
    { user: '结果如何', assistant: '还不坏。' },
    { user: '今天有点头痛', assistant: '先去测体温，不要勉强。' },
  ],
  persona: {
    description: '罗德岛医疗负责人',
    personality: '冷静精确',
  },
}

describe('KV 前缀复用稳定性、对话与 Life 同源前缀及台阶式块归档', () => {
  it('omitDynamic 下静态 System Prompt 跨不同话题提问词保持 100% 字节恒定，且无出戏措辞', () => {
    const promptTurn1 = buildSystemPrompt(
      sampleCard,
      sampleCard.resources?.motions ?? [],
      '动态记忆 A',
      true,
      sampleCard.resources?.expressions ?? [],
      { omitDynamic: true, styleQuery: '准备好了吗' },
    )
    const promptTurn2 = buildSystemPrompt(
      sampleCard,
      sampleCard.resources?.motions ?? [],
      '动态记忆 B',
      true,
      sampleCard.resources?.expressions ?? [],
      { omitDynamic: true, styleQuery: '今天有点头痛' },
    )

    expect(promptTurn1).toBe(promptTurn2)
    expect(promptTurn1).toContain('微微颔首')
    expect(promptTurn1).not.toContain('OpenGal 这个 Harness')
    expect(promptTurn1).not.toContain('皮套')
  })

  it('主对话与后台 Life 自主思考完全共用同一冻结前缀 [System + Summaries + History]', () => {
    const staticSystemPrompt = buildSystemPrompt(
      sampleCard,
      sampleCard.resources?.motions ?? [],
      undefined,
      true,
      sampleCard.resources?.expressions ?? [],
      { omitDynamic: true },
    )
    const history: ChatMessage[] = [
      { role: 'user', content: '我刚做完手术记录', dbId: 1, ts: 1000 },
      {
        role: 'assistant',
        content: '辛苦了，去喝口水休息。',
        rawPerformance: '<e:neutral>辛苦了，去喝口水休息。',
        dbId: 2,
        ts: 2000,
      },
    ]

    const frozenPrefix = buildFrozenPrefixMessages({
      staticSystemPrompt,
      summaryTexts: ['早些时候讨论了巡诊安排。'],
      priorHistory: history,
    })

    const chatReq = assembleChatTurnMessages({
      frozenPrefix,
      dynamicTail: '【你此刻的自身状态】\n- 当前心情：neutral',
      latestUserMessage: { role: 'user', content: '那我先歇十分钟' },
    })

    const lifeTailPrompt = buildSharedPrefixLifeTail({
      now: 1700000000000,
      roleName: '凯尔希',
      language: 'ja',
      state: createDefaultRoleState(1700000000000),
      recentLifeLogs: [],
      canSpeakToUser: true,
    })
    const lifeReq = assembleLifeTickFromPrefix({
      frozenPrefix,
      lifeTailPrompt,
    })

    // 前 N 条消息在主对话与 Life 心跳之间必须逐字节相等，确保 100% 命中同一服务端 KV 前缀
    expect(chatReq.slice(0, frozenPrefix.length)).toEqual(lifeReq.slice(0, frozenPrefix.length))
    expect(chatReq[chatReq.length - 1]?.role).toBe('user')
    expect(lifeReq[lifeReq.length - 1]?.role).toBe('user')
  })

  it('未达高水位绝不逐条滑窗；超 80% 高水位时一次性分块归档，且不把旧摘要套娃重写', () => {
    const messages: ChatMessage[] = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `这是第 ${i + 1} 条测试对话消息，包含足够的中文字符来占据上下文预算。`.repeat(3),
      dbId: i + 1,
      ts: 1000 + i * 100,
    }))

    // 高预算下返回 null，0 滑窗位移
    expect(
      planBlockCompaction({
        history: messages,
        turnBudget: 50_000,
        staticPrefixTokens: 500,
        protectHead: 2,
      }),
    ).toBeNull()

    // 紧预算下一次性切出前段块，且归档提示词只包含新增块原文，不包含旧摘要
    const plan = planBlockCompaction({
      history: messages,
      turnBudget: 2_500,
      staticPrefixTokens: 200,
      protectHead: 2,
    })
    expect(plan).not.toBeNull()
    expect(plan!.chunkToSummarize.length).toBeGreaterThanOrEqual(4)
    expect(plan!.remainingHistory.slice(0, 2)).toEqual(messages.slice(0, 2))
    const promptBody = JSON.stringify(plan!.chunkSummaryPrompt)
    expect(promptBody).not.toContain('既往对话分段归档摘要')
  })

  it('记忆提取器支持带过期的短期生活连续性，并将旧 role 实体自动归一化为 character', () => {
    expect(MEMORY_EXTRACTION_SYSTEM_PROMPT).not.toContain('一个月后仍然成立')
    const parsed = parseExtractedMemoryCandidates(
      JSON.stringify({
        facts: [
          {
            text: '用户这两天发烧感冒在家休息',
            entity: 'user',
            subject: '用户',
            attribute: '近期身体状况',
            object: '发烧感冒',
            polarity: true,
            attributed_to: 'user',
            importance: 8,
            confidence: 1,
            reason: '用户明确提到发烧，未来几天需要持续关心',
            valid_until: '2026-12-20T00:00:00.000Z',
            frozen: false,
          },
          {
            text: '角色最近在研读古泰拉医学手稿',
            entity: 'role',
            attributed_to: 'role',
            importance: 6,
            confidence: 1,
            reason: '角色自身近期活动',
          },
        ],
        stories: [],
      }),
    )
    expect(parsed.facts).toHaveLength(2)
    expect(parsed.facts[0]?.valid_until).toBe('2026-12-20T00:00:00.000Z')
    expect(parsed.facts[1]?.entity).toBe('character')
    expect(parsed.facts[1]?.attributed_to).toBe('character')
  })
})
