import type { MemoryApplyPayload, MemoryCandidateFact, MemoryCandidateStory } from '@shared/memory'

export interface ExtractionTranscriptEntry {
  role: 'user' | 'assistant'
  text: string
  at: number
}

export interface ExtractedStateShift {
  mood?: string
  bondDelta?: number
  followUp?: {
    afterMinutes: number
    topic: string
  } | null
}

export function relationshipStageFromBond(score: number): string {
  if (score >= 90) return '亲密'
  if (score >= 45) return '信赖'
  if (score >= 15) return '熟悉'
  return '初识'
}

export const MEMORY_EXTRACTION_SYSTEM_PROMPT = `你是角色陪伴记忆提取器。从对话记录中提取值得记住的长期事实、近期重要近况与共同故事。

每条候选必须同时满足三条标准，否则不要输出：
1 陪伴连续性：既包括长期稳定的事实（生日、身份、稳定偏好、习惯、双方关系），也包括未来几天到几周内值得持续关心的重要近况与近期打算（例如生病不适、近期考试/答辩/出差、正在追的作品或推进的事；短期近况必须给出合理的 valid_until 过期 ISO 日期，长期事实填 null）
2 可识别性：能帮助角色在后续几天或长期相处中更懂对方、延续关心
3 有依据：对话中明确提及，严禁凭空猜测
reason 必填，想不出明确理由的条目直接忽略。

facts 是关于用户、角色自身或双方关系的属性与状态事实。
entity 取值只能是：user（关于用户）/ character（关于角色自己）/ relationship（关于双方关系）。
subject：事实主语。用户写"用户"，角色写"角色"，具体事物写名字（如"用户的猫"）。
attribute：稳定、可复用的短槽位名，同一件事必须沿用同一词。单值槽位使用标准词：居住城市、生日、名字、昵称、年龄、职业、公司、学校、专业、近期身体状况、近期日程；其余用自然短词如"喜欢的饮料""猫的名字"。
object：事实取值或宾语，例如"上海""3月15日""手冲咖啡""发烧感冒休息中"。
polarity：肯定陈述为 true；否定陈述（"不喜欢""不再""已经好了"）为 false，object 仍填被否定的对象。
attributed_to 取值只能是：user（用户亲口说的）/ character（角色自己说的）/ inferred（从明确语境归纳的）。
importance 1-10：姓名、生日、明确要求记住=10；强偏好或重要近况=7；一般习惯=4。
confidence：明确陈述=1.0；归纳=0.6。
valid_until：短期近况填写预计失效的 ISO 日期字符串（如 3 天或 2 周后）；长期事实填 null。
frozen：对方明确要求"记住""别忘了"时设为 true。

对方改口时只输出最新成立的值。stories 是故事：kind 取值 event（共同经历）/ promise（约定）/ milestone（关系里程碑）/ joke（共同梗）。promise 尽量填写 due_at（ISO 日期字符串，推不出填 null）。
不记：无实质信息的寒暄、瞬间语气词。

只输出一个 JSON 对象，不要任何其他文字（state_shift 用于沉淀这段对话后的情绪余韵、关系温度变化以及是否需要稍后定点跟进关心；若对方提到"睡一小时后叫我""下午三点去面试"等需要稍后跟进的事，在 follow_up 填写预计分钟数与主题，否则填 null）：
{"facts":[{"text":"不超过40字","entity":"user","subject":"用户","attribute":"生日","object":"3月15日","polarity":true,"attributed_to":"user","importance":10,"confidence":1.0,"reason":"简短理由","valid_until":null,"frozen":false}],"stories":[{"kind":"promise","text":"不超过40字","importance":7,"reason":"简短理由","due_at":null}],"state_shift":{"mood":"neutral|happy|sad|angry|shy|calm","bond_delta":1,"follow_up":null}}
没有可提取记忆时输出 {"facts":[],"stories":[],"state_shift":{"mood":"neutral","bond_delta":0,"follow_up":null}}`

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

export function parseExtractedStateShift(raw: string): ExtractedStateShift | null {
  const m = raw.match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    const parsed = JSON.parse(m[0]) as { state_shift?: unknown }
    if (!parsed.state_shift || typeof parsed.state_shift !== 'object' || Array.isArray(parsed.state_shift)) {
      return null
    }
    const s = parsed.state_shift as Record<string, unknown>
    const mood = typeof s.mood === 'string' && s.mood.trim() ? s.mood.trim().slice(0, 32) : undefined
    const rawDelta = typeof s.bond_delta === 'number' && Number.isFinite(s.bond_delta) ? Math.round(s.bond_delta) : undefined
    const bondDelta = rawDelta !== undefined ? Math.max(-3, Math.min(3, rawDelta)) : undefined

    let followUp: ExtractedStateShift['followUp'] = null
    if (s.follow_up && typeof s.follow_up === 'object' && !Array.isArray(s.follow_up)) {
      const f = s.follow_up as Record<string, unknown>
      const mins = typeof f.after_minutes === 'number' && Number.isFinite(f.after_minutes) ? Math.round(f.after_minutes) : 0
      const topic = typeof f.topic === 'string' ? f.topic.trim().slice(0, 120) : ''
      if (mins >= 1 && mins <= 1440 && topic) {
        followUp = { afterMinutes: mins, topic }
      }
    }
    return {
      ...(mood ? { mood } : {}),
      ...(bondDelta !== undefined ? { bondDelta } : {}),
      followUp,
    }
  } catch {
    return null
  }
}
