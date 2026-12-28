import { describe, expect, it } from 'vitest'
import {
  advanceSession,
  formatSessionDuration,
  isSameActivity,
} from '@shared/witness/session'
import type { WitnessJudgeResult } from '@shared/witness/types'

function judge(partial: Partial<WitnessJudgeResult>): WitnessJudgeResult {
  return {
    present: true,
    activity: '',
    events: [],
    keep: [],
    summary: '',
    ...partial,
  }
}

describe('陪伴见证活动会话状态机', () => {
  const GAP = 10 * 60_000

  it('活动名归一化与包含关系视为同一活动', () => {
    expect(isSameActivity('玩《底特律：变人》', '玩底特律变人')).toBe(true)
    expect(isSameActivity('底特律：变人', '玩《底特律：变人》康纳线')).toBe(true)
    expect(isSameActivity('玩《底特律：变人》', '编写 OpenGal 代码')).toBe(false)
  })

  it('同活动持续刷新，短时不在保持会话，超间隔或切换活动时关闭旧会话', () => {
    const t0 = 1_700_000_000_000
    const s1 = advanceSession(null, judge({ activity: '玩《底特律：变人》', summary: '开始第一章' }), t0, GAP)
    expect(s1.closed).toBeUndefined()
    expect(s1.state?.startTs).toBe(t0)

    const s2 = advanceSession(s1.state, judge({ activity: '玩底特律变人', summary: '屋顶谈判' }), t0 + 120_000, GAP)
    expect(s2.closed).toBeUndefined()
    expect(s2.state?.startTs).toBe(t0)
    expect(s2.state?.lastPresentTs).toBe(t0 + 120_000)
    expect(s2.state?.summaries).toEqual(['开始第一章', '屋顶谈判'])

    const s3 = advanceSession(s2.state, judge({ present: false }), t0 + 300_000, GAP)
    expect(s3.closed).toBeUndefined()
    expect(s3.state?.lastPresentTs).toBe(t0 + 120_000)

    const s4 = advanceSession(s3.state, judge({ activity: '看 B站视频', summary: '切到浏览器看视频' }), t0 + 400_000, GAP)
    expect(s4.closed).toEqual({
      activity: '玩《底特律：变人》',
      startTs: t0,
      endTs: t0 + 120_000,
      summaries: ['开始第一章', '屋顶谈判'],
    })
    expect(s4.state?.activity).toBe('看 B站视频')
    expect(s4.state?.startTs).toBe(t0 + 400_000)

    const s5 = advanceSession(s4.state, judge({ present: false }), t0 + 400_000 + GAP + 1_000, GAP)
    expect(s5.closed?.activity).toBe('看 B站视频')
    expect(s5.state).toBeNull()
  })

  it('时长文案格式化正确', () => {
    expect(formatSessionDuration(15 * 60_000)).toBe('约15分')
    expect(formatSessionDuration(120 * 60_000)).toBe('约2小时')
    expect(formatSessionDuration(135 * 60_000)).toBe('约2小时15分')
  })
})
