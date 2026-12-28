import { describe, expect, it } from 'vitest'
import { buildJudgeMessages, parseJudgeResult } from '@shared/witness/judgePrompt'

describe('陪伴见证判断提示词与解析器', () => {
  it('构建包含 JSON 指令、帧元信息、近期小结与拼图的多模态消息', () => {
    const msgs = buildJudgeMessages({
      frames: [
        { n: 1, ts: 1700000000000, app: 'DetroitBecomeHuman.exe', title: 'Detroit: Become Human', unchangedCount: 2 },
        { n: 2, ts: 1700000005000, app: 'DetroitBecomeHuman.exe', title: 'Detroit: Become Human', unchangedCount: 0 },
      ],
      sheets: ['data:image/jpeg;base64,AAA', 'data:image/jpeg;base64,BBB'],
      recentSummaries: ['刚刚进入屋顶人质章节'],
      now: 1700000010000,
    })

    expect(msgs).toHaveLength(2)
    expect(msgs[0]?.role).toBe('system')
    expect(String(msgs[0]?.content)).toContain('JSON')
    expect(msgs[1]?.role).toBe('user')
    expect(Array.isArray(msgs[1]?.content)).toBe(true)
    const parts = msgs[1]!.content as Array<{ type: string; text?: string; image_url?: { url: string } }>
    expect(parts[0]?.type).toBe('text')
    expect(parts[0]?.text).toContain('DetroitBecomeHuman.exe')
    expect(parts[0]?.text).toContain('画面静止 2 次采样')
    expect(parts[0]?.text).toContain('刚刚进入屋顶人质章节')
    expect(parts.filter((p) => p.type === 'image_url')).toHaveLength(2)
  })

  it('校验并清洗模型输出：过滤越界帧号、去重截断 keep 上限 6、规范 kind 与长度', () => {
    const raw = `\`\`\`json
    {
      "present": true,
      "activity": "${'玩底特律变人'.repeat(12)}",
      "events": [
        { "frames": [0, 1, 2, 99, 2], "kind": "choice", "importance": 12, "text": "康纳选择了说服而非开枪" },
        { "frames": [3], "kind": "unknown_kind", "importance": -1, "text": "章节结束流程图显示人质获救" },
        { "frames": [1], "kind": "event", "importance": 5, "text": "   " }
      ],
      "keep": [1, 2, 3, 4, 5, 6, 7, 2, 99],
      "summary": "屋顶人质章节完成"
    }
    \`\`\``

    const parsed = parseJudgeResult(raw, 8)
    expect(parsed.present).toBe(true)
    expect(parsed.activity.length).toBeLessThanOrEqual(40)
    expect(parsed.events).toHaveLength(2)
    expect(parsed.events[0]).toEqual({
      frames: [1, 2],
      kind: 'choice',
      importance: 10,
      text: '康纳选择了说服而非开枪',
    })
    expect(parsed.events[1]).toEqual({
      frames: [3],
      kind: 'event',
      importance: 1,
      text: '章节结束流程图显示人质获救',
    })
    expect(parsed.keep).toEqual([1, 2, 3, 4, 5, 6])
    expect(parsed.summary).toBe('屋顶人质章节完成')
  })

  it('无效输出安全回退为空结果', () => {
    expect(parseJudgeResult('不是 JSON', 4)).toEqual({
      present: false,
      activity: '',
      events: [],
      keep: [],
      summary: '',
    })
    expect(parseJudgeResult('{broken', 4).present).toBe(false)
  })
})
