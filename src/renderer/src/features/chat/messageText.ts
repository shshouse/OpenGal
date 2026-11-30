const SPEECH_TAG_RE = /<\s*[ea]\s*:\s*[^<>]*?\s*>/gi

/** 去掉行内表演标签与所有空白，用于比较同一条台词的不同拼装形态。 */
export function normalizeAssistantText(value: string): string {
  return value.replace(SPEECH_TAG_RE, '').replace(/\s+/g, '')
}

/**
 * 消息正文是否对应这段台词。
 * 正文带标签和空行，TTS 分段拼接出来的文本没有，直接比较会漏配。
 */
export function assistantTextMatches(content: string, target: string): boolean {
  if (content.trim() === target.trim()) return true
  return normalizeAssistantText(content) === normalizeAssistantText(target)
}
