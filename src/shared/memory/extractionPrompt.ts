import type { MemoryApplyPayload, MemoryCandidateFact, MemoryCandidateStory } from '@shared/memory'

export interface ExtractionTranscriptEntry {
  role: 'user' | 'assistant'
  text: string
  at: number
}

export const MEMORY_EXTRACTION_SYSTEM_PROMPT = `你是角色陪伴记忆提取器。从对话记录中提取值得记住的长期事实、核心用户画像、相处默契、近期重要近况与共同故事。

每条候选必须同时满足三条标准，否则不要输出：
1 陪伴连续性：重点捕捉对方是谁、喜欢/讨厌什么、你们怎么相处（核心用户画像与相处默契），以及未来几天到几周内值得持续关心的重要近况与打算（例如生病不适、近期考试/答辩/出差、正在推进的事；短期近况必须给出合理的 valid_until 过期 ISO 日期，长期事实填 null）
2 可识别性：能帮助角色在后续相处中越来越懂对方、延续关心
3 有依据：对话中明确提及，严禁凭空猜测
reason 必填，想不出明确理由的条目直接忽略。

facts 是关于用户、角色自身或双方关系的属性与状态事实。
entity 取值只能是：user（关于用户）/ character（关于角色自己）/ relationship（关于双方相处与关系默契）。
subject：事实主语。用户写"用户"，角色写"角色"，双方关系写"我们"，具体事物写名字（如"用户的猫"）。
attribute：稳定、可复用的短槽位名，同一件事必须沿用同一词。核心画像优先使用标准槽位：性别、名字、昵称、称呼、生日、年龄、身份、职业、居住城市、作息、核心喜好、禁忌、相处方式、近期身体状况、近期日程；其余用自然短词如"猫的名字""看过的电影"。
object：事实取值或宾语，例如"男""上海""3月15日""独立开发""习惯互损不讲客套""发烧感冒休息中"。
polarity：肯定陈述为 true；否定陈述（"不喜欢""不再""已经好了"）为 false，object 仍填被否定的对象。
attributed_to 取值只能是：user（用户亲口说的）/ character（角色自己说的）/ inferred（从明确语境归纳的）。
importance 1-10：姓名、性别、生日、核心身份、相处默契或明确要求记住=10；强偏好或重要近况=8；一般长尾见闻=5。
confidence：明确陈述=1.0；归纳=0.6。
valid_until：短期近况填写预计失效的 ISO 日期字符串（如 3 天或 2 周后）；长期事实填 null。
frozen：对方明确要求"记住""别忘了"时设为 true。

对方改口时只输出最新成立的值。stories 是故事：kind 取值 event（共同经历）/ promise（约定）/ milestone（关系里程碑）/ joke（共同梗）。promise 尽量填写 due_at（ISO 日期字符串，推不出填 null）。
不记：无实质信息的寒暄、瞬间语气词。

只输出一个 JSON 对象，不要任何其他文字：
{"facts":[{"text":"不超过40字","entity":"user","subject":"用户","attribute":"生日","object":"3月15日","polarity":true,"attributed_to":"user","importance":10,"confidence":1.0,"reason":"简短理由","valid_until":null,"frozen":false}],"stories":[{"kind":"promise","text":"不超过40字","importance":7,"reason":"简短理由","due_at":null}]}
没有可提取记忆时输出 {"facts":[],"stories":[]}`

export function formatExtractionTranscript(
  entries: readonly ExtractionTranscriptEntry[],
  now = Date.now(),
): string {
  return entries
    .map((e) => {
      const ago = Math.max(0, Math.round((now - e.at) / 60_000))
      const who = e.role === 'user' ? '用户' : '角色'
      return `- ${who}（${ago} 分钟前）：${e.text}`
    })
    .join('\n')
}

function normalizeEntity(raw: unknown): MemoryCandidateFact['entity'] {
  if (raw === 'character' || raw === 'role') return 'character'
  if (raw === 'relationship') return 'relationship'
  return 'user'
}

function normalizeAttributedTo(raw: unknown): MemoryCandidateFact['attributed_to'] {
  if (raw === 'character' || raw === 'role') return 'character'
  if (raw === 'inferred') return 'inferred'
  return 'user'
}

export function parseExtractedMemoryCandidates(raw: string): MemoryApplyPayload {
  const m = raw.match(/\{[\s\S]*\}/)
  if (!m) return { facts: [], stories: [] }
  try {
    const parsed = JSON.parse(m[0]) as { facts?: unknown[]; stories?: unknown[] }
    const facts: MemoryCandidateFact[] = []
    for (const item of Array.isArray(parsed.facts) ? parsed.facts : []) {
      if (!item || typeof item !== 'object') continue
      const f = item as Record<string, unknown>
      if (typeof f.text !== 'string' || !f.text.trim() || typeof f.reason !== 'string' || !f.reason.trim()) {
        continue
      }
      facts.push({
        text: f.text.trim(),
        entity: normalizeEntity(f.entity),
        subject: typeof f.subject === 'string' ? f.subject : null,
        attribute: typeof f.attribute === 'string' ? f.attribute : null,
        object: typeof f.object === 'string' ? f.object : null,
        polarity: typeof f.polarity === 'boolean' ? f.polarity : true,
        attributed_to: normalizeAttributedTo(f.attributed_to),
        importance: typeof f.importance === 'number' && Number.isFinite(f.importance) ? f.importance : 5,
        confidence: typeof f.confidence === 'number' && Number.isFinite(f.confidence) ? f.confidence : 0.8,
        reason: f.reason.trim(),
        valid_until: typeof f.valid_until === 'string' && f.valid_until.trim() ? f.valid_until.trim() : null,
        frozen: Boolean(f.frozen),
      })
    }

    const VALID_STORY_KINDS = new Set(['event', 'promise', 'milestone', 'joke'])
    const stories: MemoryCandidateStory[] = []
    for (const item of Array.isArray(parsed.stories) ? parsed.stories : []) {
      if (!item || typeof item !== 'object') continue
      const s = item as Record<string, unknown>
      if (typeof s.text !== 'string' || !s.text.trim() || typeof s.reason !== 'string' || !s.reason.trim()) {
        continue
      }
      const kind = typeof s.kind === 'string' && VALID_STORY_KINDS.has(s.kind)
        ? (s.kind as MemoryCandidateStory['kind'])
        : 'event'
      stories.push({
        kind,
        text: s.text.trim(),
        importance: typeof s.importance === 'number' && Number.isFinite(s.importance) ? s.importance : 6,
        reason: s.reason.trim(),
        due_at: typeof s.due_at === 'string' && s.due_at.trim() ? s.due_at.trim() : null,
      })
    }
    return { facts, stories }
  } catch {
    return { facts: [], stories: [] }
  }
}
