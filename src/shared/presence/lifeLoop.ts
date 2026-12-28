import type { LifeLogEntry, RoleStateSnapshot } from '../role/types'

export type LifeAction =
  | { type: 'speak'; line: string; rawLine?: string; emotion?: string }
  | { type: 'write_diary'; title: string; content: string }
  | { type: 'search_interest'; query: string }
  | { type: 'change_outfit'; outfitId: string }
  | { type: 'observe_screen' }
  | { type: 'rest'; reason?: string }

export interface LifeDecision {
  thought: string
  mood: string
  energyDelta: number
  activity: string
  shortTermGoal?: string
  action: LifeAction
  nextTickSec: number
}

export interface LifeTickContext {
  now: number
  roleName: string
  language?: string
  personaSummary: string
  memoryBlock?: string
  styleAnchors?: string
  state: RoleStateSnapshot
  recentLifeLogs: readonly LifeLogEntry[]
  recentChatLines: readonly string[]
  activeWindowTitle?: string
  userIdleSec?: number
  witnessToday?: string
  availableOutfits?: readonly string[]
  canSpeakToUser: boolean
  canObserveScreen?: boolean
}

const MIN_TICK_SEC = 20
const MAX_TICK_SEC = 1800
const DEFAULT_TICK_SEC = 90
const RECORD_LANGUAGE = '简体中文'
const INLINE_PERFORMANCE_TAG = /<\s*[ea]\s*:\s*[^<>]*?\s*>/gi
const FIRST_EMOTION_TAG = /<\s*e\s*:\s*([^<>\s]+)\s*>/i

function stripPerformanceTags(text: string): string {
  return text.replace(INLINE_PERFORMANCE_TAG, '').replace(/\s{2,}/g, ' ').trim()
}

function extractFirstEmotion(text: string): string | undefined {
  const m = FIRST_EMOTION_TAG.exec(text)
  return m?.[1]?.trim() || undefined
}

export function clampTickSec(sec: unknown): number {
  const n = typeof sec === 'number' ? sec : Number(sec)
  if (!Number.isFinite(n)) return DEFAULT_TICK_SEC
  return Math.min(MAX_TICK_SEC, Math.max(MIN_TICK_SEC, Math.round(n)))
}

export function clampEnergy(current: number, delta: unknown): number {
  const d = typeof delta === 'number' && Number.isFinite(delta) ? Math.max(-20, Math.min(25, Math.round(delta))) : 0
  return Math.max(5, Math.min(100, current + d))
}

/**
 * 构建附加在主对话冻结前缀末尾的无痕 Life 自主思考尾块：
 * 不改动前面的静态 System Prompt 与聊天历史，直接命中主会话已预热的前缀复用。
 */
export function buildSharedPrefixLifeTail(ctx: Omit<LifeTickContext, 'personaSummary' | 'recentChatLines'>): string {
  const date = new Date(ctx.now)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const outfitsLine = ctx.availableOutfits?.length
    ? `可用服装 ID：${ctx.availableOutfits.join(', ')}`
    : '无额外可切换服装'

  const logsText = ctx.recentLifeLogs.length
    ? ctx.recentLifeLogs
        .slice(-5)
        .map((item) => `- [${item.kind}] ${item.title ? `${item.title}：` : ''}${item.content}`)
        .join('\n')
    : '（暂无近期生活记录）'

  const allowObserve = ctx.canObserveScreen !== false
  const actionOptions = allowObserve
    ? 'rest|speak|write_diary|search_interest|change_outfit|observe_screen'
    : 'rest|speak|write_diary|search_interest|change_outfit'
  const observePrompt = allowObserve
    ? '看一眼对方屏幕在忙什么（observe_screen）、'
    : ''
  const observeNote = allowObserve
    ? ''
    : '注意：当前无需再次观察屏幕（未开启画面观察或刚才已看过），电脑前台窗口名称已在上方给出，请勿重复选择 observe_screen，安心做自己的事或适当拉长 nextTickSec 休息即可。'

  return [
    '【内部自主生活切片（此轮为你的内心活动与自主行为决策，对方看不见本条指令）】',
    `当前时间：${hh}:${mm}`,
    `当前状态：心情=${ctx.state.mood}，精力=${ctx.state.energy}/100，正在做=${ctx.state.currentActivity}，关系=${ctx.state.relationshipStage}`,
    ctx.state.shortTermGoal ? `近期打算：${ctx.state.shortTermGoal}` : '',
    ctx.activeWindowTitle ? `电脑前台窗口：${ctx.activeWindowTitle}` : '',
    typeof ctx.userIdleSec === 'number' ? `距上次互动：${ctx.userIdleSec} 秒` : '',
    ctx.witnessToday ? ctx.witnessToday : '',
    ctx.memoryBlock ? `\n${ctx.memoryBlock}` : '',
    '',
    '你刚才的生活轨迹：',
    logsText,
    '',
    `请结合上面我们刚才的真实对话上下文与你此刻的心绪，自然延续自己的日常：可以查一个感兴趣的具体话题（search_interest）、${observePrompt}把刚才的感想或见闻写成一篇有细节的个人日记（write_diary）、换套合时宜的装扮（change_outfit）、或者安静休息（rest）。`,
    '只有在确实有话想主动分享、或结合刚才聊天的事想自然接一句关心时，才选择 speak；不要机械重复问候。',
    ctx.language ? `如果选择 speak，line 台词必须使用 ${ctx.language} 语言，可在句中带 <e:表情> 标签。` : '',
    `除 speak 的 line 外，thought、activity、shortTermGoal 以及 write_diary 的 title 和 content 一律使用${RECORD_LANGUAGE}，保持你本人的语气，不要在非台词字段写 <e:...> 标签。`,
    !ctx.canSpeakToUser ? '注意：当前请勿主动打扰对方（不可选 speak），做你自己的事即可。' : '',
    observeNote,
    outfitsLine,
    '',
    '本轮破例只输出一个 JSON 对象，严禁输出 Markdown 围栏或多余解释：',
    `{"thought":"一句符合你口吻的内心独白","mood":"neutral|happy|sad|thinking|sleepy|relaxed|excited","energyDelta":0,"activity":"简短描述你正在做什么","shortTermGoal":"可选近期小打算","action":{"type":"${actionOptions}","line":"仅speak必填","title":"仅write_diary必填","content":"仅write_diary必填","query":"仅search_interest必填","outfitId":"仅change_outfit必填"},"nextTickSec":90}`,
    'nextTickSec 由你自己决定下次思考间隔（专注做事设 30-90 秒，安静休息或对方忙碌设 180-900 秒）。',
  ]
    .filter(Boolean)
    .join('\n')
}

export function buildLifeTickMessages(ctx: LifeTickContext): Array<{ role: 'system' | 'user'; content: string }> {
  const system = [
    `你是「${ctx.roleName}」，真实地生活在用户的电脑里（Life 模式持续自主循环）。`,
    `核心人设：${ctx.personaSummary}`,
    ctx.styleAnchors ? `\n${ctx.styleAnchors}` : '',
    ctx.memoryBlock ? `\n${ctx.memoryBlock}` : '',
    `除 speak 的 line 外，thought、activity、shortTermGoal 以及 write_diary 的 title 和 content 一律使用${RECORD_LANGUAGE}。`,
  ]
    .filter(Boolean)
    .join('\n')

  const chatSnippet = ctx.recentChatLines.length
    ? `\n\n【最近对话片段】\n${ctx.recentChatLines.slice(-4).join('\n')}`
    : ''

  return [
    { role: 'system', content: system },
    { role: 'user', content: buildSharedPrefixLifeTail(ctx) + chatSnippet },
  ]
}

export interface ParseLifeDecisionOptions {
  allowSpeak?: boolean
  allowObserveScreen?: boolean
}

export function parseLifeDecision(
  raw: string,
  allowSpeakOrOpts: boolean | ParseLifeDecisionOptions = true,
): LifeDecision {
  const allowSpeak =
    typeof allowSpeakOrOpts === 'boolean' ? allowSpeakOrOpts : (allowSpeakOrOpts.allowSpeak ?? true)
  const allowObserveScreen =
    typeof allowSpeakOrOpts === 'boolean' ? true : (allowSpeakOrOpts.allowObserveScreen ?? true)
  const match = raw.match(/\{[\s\S]*\}/)
  if (!match) {
    return {
      thought: stripPerformanceTags(raw).slice(0, 120) || '安静待了一会儿',
      mood: 'neutral',
      energyDelta: 0,
      activity: '安静待机',
      action: { type: 'rest' },
      nextTickSec: DEFAULT_TICK_SEC,
    }
  }

  try {
    const parsed = JSON.parse(match[0]) as Record<string, unknown>
    const thought =
      typeof parsed.thought === 'string' ? stripPerformanceTags(parsed.thought).slice(0, 300) : ''
    const mood = typeof parsed.mood === 'string' && parsed.mood.trim() ? parsed.mood.trim().slice(0, 32) : 'neutral'
    const activity =
      typeof parsed.activity === 'string' && parsed.activity.trim()
        ? stripPerformanceTags(parsed.activity).slice(0, 48)
        : '安静待机'
    const shortTermGoal =
      typeof parsed.shortTermGoal === 'string'
        ? stripPerformanceTags(parsed.shortTermGoal).slice(0, 120)
        : undefined
    let nextTickSec = clampTickSec(parsed.nextTickSec)
    const energyDelta = typeof parsed.energyDelta === 'number' ? parsed.energyDelta : 0

    const rawAction =
      typeof parsed.action === 'object' && parsed.action !== null
        ? (parsed.action as Record<string, unknown>)
        : {}
    const type = typeof rawAction.type === 'string' ? rawAction.type : 'rest'

    let action: LifeAction = { type: 'rest' }
    if (type === 'speak' && allowSpeak && typeof rawAction.line === 'string' && rawAction.line.trim()) {
      const rawLine = rawAction.line.trim()
      const cleanLine = stripPerformanceTags(rawLine)
      const emotion = extractFirstEmotion(rawLine) ?? mood
      if (cleanLine) {
        action = {
          type: 'speak',
          line: cleanLine,
          rawLine,
          ...(emotion ? { emotion } : {}),
        }
      }
    } else if (type === 'write_diary' && typeof rawAction.content === 'string' && rawAction.content.trim()) {
      action = {
        type: 'write_diary',
        title:
          typeof rawAction.title === 'string' && rawAction.title.trim()
            ? stripPerformanceTags(rawAction.title).slice(0, 60)
            : '随笔',
        content: stripPerformanceTags(rawAction.content).slice(0, 1000),
      }
    } else if (type === 'search_interest' && typeof rawAction.query === 'string' && rawAction.query.trim()) {
      action = { type: 'search_interest', query: rawAction.query.trim().slice(0, 80) }
    } else if (type === 'change_outfit' && typeof rawAction.outfitId === 'string' && rawAction.outfitId.trim()) {
      action = { type: 'change_outfit', outfitId: rawAction.outfitId.trim() }
    } else if (type === 'observe_screen') {
      if (allowObserveScreen) {
        action = { type: 'observe_screen' }
      } else {
        action = { type: 'rest', reason: 'screen-observation-unavailable' }
        nextTickSec = Math.max(nextTickSec, 180)
      }
    }

    return {
      thought: thought || `正在${activity}`,
      mood,
      energyDelta,
      activity,
      ...(shortTermGoal !== undefined ? { shortTermGoal } : {}),
      action,
      nextTickSec,
    }
  } catch {
    return {
      thought: '思绪稍微走神了一下',
      mood: 'neutral',
      energyDelta: 0,
      activity: '发呆中',
      action: { type: 'rest' },
      nextTickSec: DEFAULT_TICK_SEC,
    }
  }
}
