import { describe, expect, it } from 'vitest'
import { formatClock, formatDivider, layoutThread } from '../../src/renderer/src/features/chat/threadLayout'

const MIN = 60_000
const NOW = new Date(2026, 11, 20, 15, 0).getTime()
const TODAY_2PM = new Date(2026, 11, 20, 14, 0).getTime()

describe('thread layout', () => {
  it('opens the thread with a divider and groups quick replies from the same side', () => {
    const slots = layoutThread(
      [
        { role: 'assistant', ts: TODAY_2PM },
        { role: 'assistant', ts: TODAY_2PM + MIN },
        { role: 'user', ts: TODAY_2PM + 2 * MIN },
      ],
      NOW,
    )
    expect(slots).toEqual([
      { divider: '14:00', continued: false },
      { divider: null, continued: true },
      { divider: null, continued: false },
    ])
  })

  it('breaks the group after five minutes and adds a divider after fifteen', () => {
    const slots = layoutThread(
      [
        { role: 'assistant', ts: TODAY_2PM },
        { role: 'assistant', ts: TODAY_2PM + 6 * MIN },
        { role: 'assistant', ts: TODAY_2PM + 30 * MIN },
      ],
      NOW,
    )
    expect(slots.map((s) => s.continued)).toEqual([false, false, false])
    expect(slots.map((s) => s.divider)).toEqual(['14:00', null, '14:30'])
  })

  it('adds a divider when the day changes even within fifteen minutes', () => {
    const lateNight = new Date(2026, 11, 19, 23, 58).getTime()
    const slots = layoutThread(
      [
        { role: 'user', ts: lateNight },
        { role: 'user', ts: lateNight + 4 * MIN },
      ],
      NOW,
    )
    expect(slots[1]).toEqual({ divider: '00:02', continued: false })
  })

  it('keeps entries without a timestamp attached to the previous group', () => {
    const slots = layoutThread(
      [
        { role: 'assistant', ts: TODAY_2PM },
        { role: 'assistant', ts: null },
      ],
      NOW,
    )
    expect(slots[1]).toEqual({ divider: null, continued: true })
  })
})

describe('thread time labels', () => {
  it('formats clock time with leading zeros', () => {
    expect(formatClock(new Date(2026, 0, 1, 9, 5).getTime())).toBe('09:05')
  })

  it('names yesterday, this year and older dates', () => {
    expect(formatDivider(new Date(2026, 11, 19, 21, 30).getTime(), NOW)).toBe('昨天 21:30')
    expect(formatDivider(new Date(2026, 11, 18, 14, 14).getTime(), NOW)).toBe('12月18日 14:14')
    expect(formatDivider(new Date(2025, 2, 3, 8, 0).getTime(), NOW)).toBe('2025年3月3日 08:00')
  })
})
