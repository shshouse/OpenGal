import { describe, expect, it } from 'vitest'
import {
  assistantTextMatches,
  normalizeAssistantText,
} from '../../src/renderer/src/features/chat/messageText'

describe('台词正文与分段文本匹配', () => {
  it('标签和空行不影响匹配', () => {
    const content = '<e:closed>悪くない。\n\n二十時二十分だ。'
    expect(assistantTextMatches(content, '悪くない。二十時二十分だ。')).toBe(true)
  })

  it('多段动作标签同样能匹配', () => {
    const content = '<a:wave>你回来啦<e:happy>今天怎么样？'
    expect(assistantTextMatches(content, '你回来啦今天怎么样？')).toBe(true)
  })

  it('不同台词不匹配', () => {
    expect(assistantTextMatches('覚えていない。', '記録を当たった。')).toBe(false)
  })

  it('规范化只去掉标签与空白，不改动文字', () => {
    expect(normalizeAssistantText('<e:neutral> 你 好 ')).toBe('你好')
  })
})
