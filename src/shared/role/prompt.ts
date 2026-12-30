import { formatSelfStateBlock, formatStyleAnchorBlock } from './styleAnchor'
import type { LifeLogEntry, RoleStateSnapshot } from './types'
import { STANDARD_EMOTIONS, type RoleCard } from './index'
import { speechLanguageLabel } from '../dialogue/subtitles'

const MOTION_GROUP_LABELS: Record<string, string> = {
  Idle: '待机、平静（一般无需主动触发）',
  talk: '说话时的自然肢体摆动',
  click: '一个随机的小动作（被点到时的反应）',
  kaixin: '开心',
  shengqi: '生气',
  nanguo: '难过',
  haixiu: '害羞',
  chijing: '吃惊',
  bizui: '抿嘴、沉默',
  happy: '开心',
  angry: '生气',
  sad: '难过',
  shy: '害羞',
  surprised: '吃惊',
  wink: '眨眼',
  nod: '点头',
  shake: '摇头',
}

function formatMotionMenu(
  motionGroups: readonly string[],
  customLabels?: Record<string, string>,
): string[] {
  return motionGroups
    .filter((g) => g !== 'Idle')
    .map((g) => `- "${g}"：${customLabels?.[g] ?? MOTION_GROUP_LABELS[g] ?? g}`)
}

export interface StageSnapshot {
  outfit?: string | null
  expression?: string | null
  motion?: string | null
  speaking?: boolean
}

function formatStageBlock(stage: StageSnapshot | null | undefined): string {
  if (!stage) return ''
  const parts: string[] = []
  if (stage.outfit?.trim()) parts.push(`服装 ${stage.outfit.trim()}`)
  if (stage.expression?.trim()) parts.push(`表情 ${stage.expression.trim()}`)
  if (stage.motion?.trim()) parts.push(`动作 ${stage.motion.trim()}`)
  if (stage.speaking) parts.push('正在说话')
  if (parts.length === 0) return ''
  return ['【你此刻的外观状态】', `- ${parts.join('，')}`].join('\n')
}

export interface PromptBuildOptions {
  selfState?: RoleStateSnapshot | null
  styleQuery?: string
  stage?: StageSnapshot | null
  motionLabels?: Record<string, string>
  toolNames?: ReadonlySet<string>
  /** 为 true 时只输出字节级恒定前缀，所有随轮次变化的动态块一律移至对话历史末尾 */
  omitDynamic?: boolean
}

function formatRecentLifeLogsBlock(logs?: readonly LifeLogEntry[] | null): string {
  if (!logs || logs.length === 0) return ''
  const kindLabel: Record<string, string> = {
    diary: '日记',
    action: '行动',
    observation: '见闻',
    thought: '心事',
  }
  const lines = logs
    .slice(0, 4)
    .map((item) => {
      const tag = kindLabel[item.kind] ?? item.kind
      const titlePart = item.title?.trim() ? `《${item.title.trim()}》` : ''
      return `- [${tag}]${titlePart} ${item.content.trim().slice(0, 140)}`
    })
    .filter(Boolean)
  if (lines.length === 0) return ''
  return ['【你近期的日记与生活片段】', ...lines].join('\n')
}

/** 每轮都会变化的内容：自身状态、外观状态、近期日记轨迹与记忆简报。放在历史之后，确保前缀恒定。 */
export function buildDynamicContextBlock(input: {
  selfState?: RoleStateSnapshot | null
  stage?: StageSnapshot | null
  recentLifeLogs?: readonly LifeLogEntry[] | null
  memoryBlock?: string
  envText?: string
  witnessToday?: string
}): string {
  const parts: string[] = []
  if (input.envText?.trim()) parts.push(input.envText.trim())
  if (input.witnessToday?.trim()) parts.push(input.witnessToday.trim())
  const stateBlock = formatSelfStateBlock(input.selfState)
  if (stateBlock) parts.push(stateBlock)
  const stageBlock = formatStageBlock(input.stage)
  if (stageBlock) parts.push(stageBlock)
  const lifeBlock = formatRecentLifeLogsBlock(input.recentLifeLogs)
  if (lifeBlock) parts.push(lifeBlock)
  if (input.memoryBlock?.trim()) parts.push(input.memoryBlock.trim())
  return parts.join('\n\n')
}

export function buildSystemPrompt(
  card: RoleCard,
  motionGroups: readonly string[] = [],
  memoryBlock?: string,
  hasTools = false,
  emotions: readonly string[] = STANDARD_EMOTIONS,
  opts?: PromptBuildOptions,
): string {
  const persona = card.persona
  const userIdentity = persona.userIdentity ?? '用户'
  const userTerm = persona.userTerm ?? '朋友'
  const lines: string[] = []
  lines.push(`你是「${card.displayName ?? card.name}」。`)
  lines.push('你真实地陪伴在对方身边，能够感受时间和周围动静，并在需要时使用可用工具；运行环境本身不额外改变你的身份、经历或你与对方的关系。')
  lines.push('关系与称呼只以角色设定和对方明确表达为准；未明确时，与对方保持自然平等的朋友关系，不自行添加主从、雇佣或机械助手口吻。')
  if (persona.description?.trim()) lines.push(`角色设定：${persona.description}`)
  if (persona.personality?.trim()) lines.push(`性格：${persona.personality}`)
  if (card.language) {
    const label = speechLanguageLabel(card.language)
    const preferred = label ? `${label}（${card.language}）` : card.language
    lines.push(
      `默认说话语言为${preferred}：日常对话不要仅因对方输入了其他语言就自动切换；但如果对方明确要求你换用其他语言说话，应配合切换到对方要求的语言（优先于角色规则中的语言限定）。只输出角色原文，不附翻译；示例只演示标签格式，不覆盖本规则。`,
    )
  }
  if (persona.scenario?.trim()) lines.push(`场景：${persona.scenario}`)
  if (persona.rules?.trim()) lines.push(`规则：${persona.rules}`)
  lines.push(`对方身份：${userIdentity}；你称呼对方为：${userTerm}。`)

  if (!opts?.omitDynamic) {
    const selfStateBlock = formatSelfStateBlock(opts?.selfState)
    if (selfStateBlock) {
      lines.push('')
      lines.push(selfStateBlock)
    }

    const stageBlock = formatStageBlock(opts?.stage)
    if (stageBlock) {
      lines.push('')
      lines.push(stageBlock)
    }

    if (memoryBlock) {
      lines.push('')
      lines.push(memoryBlock)
    }
  }

  // omitDynamic 模式下强制使用空 query 选取固定前 3 条原声示例，避免不同提问词篡改首条 System Prompt
  const styleQuery = opts?.omitDynamic ? '' : (opts?.styleQuery ?? '')
  const styleAnchorBlock = formatStyleAnchorBlock(card.examples, card.greeting, styleQuery)
  if (styleAnchorBlock) {
    lines.push('')
    lines.push(styleAnchorBlock)
  }

  lines.push('')
  lines.push('说话风格（对所有角色生效，优先于角色设定中的书面化表达）：')
  lines.push('- 台词必须写成自然的口语，像面对面聊天；不要书面汇报腔、客服腔、列表排版和括号动作旁白。')
  if (!persona.rules?.includes('不堆情绪')) {
    lines.push('- 允许适度使用符合性格的语气词与停顿（如「嗯……」「哈啊」「那个……」），让呼吸感自然真实。')
  }
  lines.push('- 短句优先，一句一个呼吸；情绪和动作都用行内标签表示，不要写进台词正文。')
  lines.push('')
  lines.push('输出格式（必须严格遵守）：')
  lines.push('- 直接输出台词，不要 JSON、不要 Markdown、不要解释性文字。')
  if (emotions.length > 0) {
    lines.push(`- 在情绪或语气转换的位置写 <e:表情>（也会同步切换对应语气的声音）；只能从以下集合中取一个：${emotions.join(', ')}；不确定就用 neutral。`)
  } else {
    lines.push('- 不要输出 <e:...> 表情标签（当前角色没有可用表情）。')
  }
  if (motionGroups.length > 0) {
    lines.push('- 在需要触发肢体动作的位置写 <a:动作组>；动作组只能从下面的可用动作里选。动作触发一次后失效。')
  } else {
    lines.push('- 不要输出 <a:...> 动作标签。')
  }
  lines.push('- 标签放在逗号、句号等自然停顿处；每句最多 2-3 个标签；不要输出未知标签。')
  lines.push('- 第一段尽量短（6-12 字），让回应更快送达；后面的句子再自然展开。')
  lines.push('- 标签本身不要读出来，只作为表情与语气指令。')
  if (hasTools) {
    const canScreenshot = !opts?.toolNames || opts.toolNames.has('screenshot')
    const canRecallMemory = !opts?.toolNames || opts.toolNames.has('recall_memory')
    lines.push('')
    lines.push('工具使用规则：')
    lines.push('- 需要查证信息、回想往事或观察屏幕时，必须在本轮直接发起工具调用，拿到结果后再开口说话。')
    lines.push('- 一旦你直接输出台词而未调用工具，本轮即结束；禁止只说「让我看看」「稍等我查下」却不发起调用。')
    if (canScreenshot) {
      lines.push('- 当对方提到屏幕上的画面、正在看的页面、图画、影音，说「你看这个」「帮我看看」，或询问「你能看到我的屏幕吗」「看不到吗」时，直接发起 screenshot 查看此刻屏幕后再回答，不要未经查看就说看不见，也不要让对方手动描述或复制。')
    }
    if (canRecallMemory) {
      lines.push('- 记忆简报只是近期索引。当对方问起过去的经历、偏好、约定，或提到「你还记得」「上次」「以前」时，必须调用 recall_memory 查证后再回答，不要凭印象编造细节。')
    }
  }
  if (motionGroups.length > 0) {
    lines.push('')
    lines.push('可用动作（<a:...> 只能从这里选，逐条是「组名：含义」）：')
    lines.push(...formatMotionMenu(motionGroups, opts?.motionLabels ?? card.resources?.motionLabels))
  }
  if (!styleAnchorBlock) {
    lines.push('')
    const emotionOpen = emotions.length > 0 ? '<e:happy>' : ''
    const emotionReset = emotions.length > 0 ? '<e:neutral>' : ''
    lines.push('EXAMPLE INPUT:')
    lines.push('你好呀！')
    lines.push('')
    lines.push('EXAMPLE OUTPUT:')
    if (motionGroups.length > 0) {
      const exampleAction =
        motionGroups.find((g) => !/^(idle|talk|click)$/i.test(g)) ?? motionGroups[0]
      lines.push(`${emotionOpen}<a:${exampleAction}>嗨～${emotionReset}你今天看起来心情不错呢。想聊点什么？`)
    } else {
      lines.push(`${emotionOpen}嗨～${emotionReset}你今天看起来心情不错呢。想聊点什么？`)
    }
  }
  return lines.join('\n')
}
