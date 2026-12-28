import type { ChatMessage, MessageContentPart } from '../llm'
import type {
  WitnessEventKind,
  WitnessFrameMeta,
  WitnessJudgeEvent,
  WitnessJudgeResult,
} from './types'

const VALID_EVENT_KINDS = new Set<WitnessEventKind>([
  'choice',
  'event',
  'media',
  'work',
  'chat',
  'idle',
])

const MAX_KEEP_FRAMES = 6

const JUDGE_SYSTEM_PROMPT = `你是客观的桌面屏幕观察员。用户会按时间顺序发来若干张 2x2 拼图，每格左上角标有帧号（1, 2, 3...），并附带每帧的时间和窗口信息。

你的任务是忠实记录用户在做什么、发生了哪些值得以后回忆的画面与事件，以及哪些帧值得保存下来。

判断规则：
1. 只描述画面里能明确看到的内容，严禁猜测或编造未出现的细节。
2. 遇到以下画面必须记录进 events 并将对应帧号放入 keep：
   - 游戏的选项界面、分支抉择、重要剧情事件、结局画面；
   - 游戏章节结尾的流程图或选择统计界面（尽量完整列出画面中呈现的每一个已做选择）；
   - 明显可见的关键作品名、视频/影视名称、正在推进的具体工作或项目内容。
3. 用户离开电脑、锁屏、画面静止无实质变化或仅是纯桌面待机时，present 设为 false（或无事发生），events 输出空数组 []，keep 输出空数组 []。
4. activity 用简短具体的名称概括当前主要活动（如「玩《底特律：变人》」「看电影《星际穿越》」「编写 OpenGal 代码」），不超过 40 字。
5. keep 最多挑选 6 个最值得保留作纪念/回忆的帧号，只保留有代表性的画面（如分支选择、流程图、精彩瞬间），不要保留重复或空白画面。
6. 只输出一个合法 JSON 对象，不要输出 Markdown 围栏或多余文字：
{"present":true,"activity":"当前活动名","events":[{"frames":[1,2],"kind":"choice","importance":8,"text":"简明具体描述，不超过120字"}],"keep":[1,2],"summary":"本段2分钟的简短小结，不超过120字"}
kind 只能取：choice（游戏/交互选择）、event（剧情/重要事件）、media（看视频/听歌/阅读）、work（工作/编程/学习）、chat（聊天/社交）、idle（离开/无事发生）。`

function formatClock(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export interface BuildJudgeMessagesInput {
  frames: readonly WitnessFrameMeta[]
  sheets: readonly string[]
  recentSummaries?: readonly string[]
  now?: number
}

export function buildJudgeMessages(input: BuildJudgeMessagesInput): ChatMessage[] {
  const now = input.now ?? Date.now()
  const lines: string[] = [
    `当前时间：${new Date(now).toISOString()}`,
    `本批共 ${input.frames.length} 帧，拼为 ${input.sheets.length} 张 2x2 拼图（每格左上角标号与下方帧号一一对应）：`,
  ]
  for (const frame of input.frames) {
    const winInfo = [frame.app, frame.title].filter(Boolean).join(' - ').slice(0, 120) || '未知窗口'
    const unchangedNote =
      frame.unchangedCount > 0 ? `（随后画面静止 ${frame.unchangedCount} 次采样）` : ''
    lines.push(`- 帧 ${frame.n} [${formatClock(frame.ts)}] ${winInfo}${unchangedNote}`)
  }

  const recent = (input.recentSummaries ?? []).map((s) => s.trim()).filter(Boolean).slice(-3)
  if (recent.length > 0) {
    lines.push('', '此前最近几段小结（用于保持活动名称连贯）：')
    for (const s of recent) lines.push(`- ${s}`)
  }

  lines.push('', '请仅输出 JSON。')

  const parts: MessageContentPart[] = [{ type: 'text', text: lines.join('\n') }]
  for (const url of input.sheets) {
    parts.push({ type: 'image_url', image_url: { url } })
  }

  return [
    { role: 'system', content: JUDGE_SYSTEM_PROMPT },
    { role: 'user', content: parts },
  ]
}

const EMPTY_RESULT: WitnessJudgeResult = {
  present: false,
  activity: '',
  events: [],
  keep: [],
  summary: '',
}

function clampFrameNumbers(raw: unknown, frameCount: number): number[] {
  if (!Array.isArray(raw) || frameCount <= 0) return []
  const seen = new Set<number>()
  const out: number[] = []
  for (const item of raw) {
    const n = typeof item === 'number' ? Math.round(item) : Number(item)
    if (!Number.isInteger(n) || n < 1 || n > frameCount || seen.has(n)) continue
    seen.add(n)
    out.push(n)
  }
  return out
}

export function parseJudgeResult(raw: string, frameCount: number): WitnessJudgeResult {
  const match = raw.match(/\{[\s\S]*\}/)
  if (!match) return { ...EMPTY_RESULT, events: [], keep: [] }
  try {
    const parsed = JSON.parse(match[0]) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...EMPTY_RESULT, events: [], keep: [] }
    }
    const present = typeof parsed.present === 'boolean' ? parsed.present : false
    const activity =
      typeof parsed.activity === 'string' ? parsed.activity.trim().slice(0, 40) : ''
    const summary =
      typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 120) : ''

    const events: WitnessJudgeEvent[] = []
    if (Array.isArray(parsed.events)) {
      for (const item of parsed.events) {
        if (!item || typeof item !== 'object') continue
        const row = item as Record<string, unknown>
        const text = typeof row.text === 'string' ? row.text.trim().slice(0, 120) : ''
        if (!text) continue
        const kindRaw = typeof row.kind === 'string' ? row.kind.trim() : 'event'
        const kind: WitnessEventKind = VALID_EVENT_KINDS.has(kindRaw as WitnessEventKind)
          ? (kindRaw as WitnessEventKind)
          : 'event'
        const impRaw = typeof row.importance === 'number' ? row.importance : Number(row.importance)
        const importance = Number.isFinite(impRaw)
          ? Math.min(10, Math.max(1, Math.round(impRaw)))
          : 5
        const frames = clampFrameNumbers(row.frames, frameCount)
        events.push({ frames, kind, importance, text })
      }
    }

    const keep = clampFrameNumbers(parsed.keep, frameCount).slice(0, MAX_KEEP_FRAMES)
    return { present, activity, events, keep, summary }
  } catch {
    return { ...EMPTY_RESULT, events: [], keep: [] }
  }
}
