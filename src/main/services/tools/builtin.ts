import { desktopCapturer, app, screen } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import fg from 'fast-glob'
import { registerTool } from './registry'
import { defineTool, type DefinedTool } from './defineTool'
import {
  localFileSearchSchema,
  lookScreenSchema,
  readWebPageSchema,
  recallMemorySchema,
  recallSceneSchema,
  screenshotSchema,
  webSearchSchema,
} from './schemas'
import { sanitizeWebText, wrapWebContent, MAX_SNIPPET_CHARS } from './webFirewall'
import { readConfig } from '../config/store'
import { getMemoryBlock, recallVerbatim } from '../memory'
import { memoryDbReady, searchMessages, visibleMessageText } from '../memory/db'
import { resolveRoleAttachmentPath, SELF_ATTACHMENT_PREFIX } from '../infra/media'
import { logBus } from '../infra/logBus'
import { isForegroundExcluded } from '../perception/envContext'
import { isScreenWatchEnabled, lookAtScreen } from '../perception/screenWatch'
import {
  SCENE_RECALL_MARKER,
  SCREEN_FALLBACK_MARKER,
  SCREEN_FRAME_MARKER,
  SCREEN_SHEET_MARKER,
} from '@shared/presence/screen'
import { actTool } from './act'
import { changeOutfitTool } from './outfit'

type RetryFn = <T>(task: () => Promise<T>, opts?: { retries?: number }) => Promise<T>
async function withRetry<T>(task: () => Promise<T>, retries = 2): Promise<T> {
  const mod = (await import('p-retry')) as unknown as { default?: RetryFn } & RetryFn
  const pRetry = (mod.default ?? mod) as RetryFn
  return pRetry(task, { retries })
}

export const SCREENSHOT_MARKER = SCREEN_FRAME_MARKER

const SCREENSHOT_COOLDOWN_MS = 3_000
let lastShotAt = 0
let shooting: Promise<string> | null = null

// 同一查询短时间内只打一次搜索后端：模型换词重试时，重复 query 直接吃缓存
const SEARCH_CACHE_TTL_MS = 120_000
const SEARCH_CACHE_MAX = 20
const searchCache = new Map<string, { at: number; text: string }>()

/** 拍一张当前屏幕，返回 data URL。冷却期没到就先补齐间隔，不把上一张当这一张交出去。 */
async function captureFrame(): Promise<string> {
  const wait = lastShotAt + SCREENSHOT_COOLDOWN_MS - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 1280, height: 1280 },
  })
  const cursorPoint = screen.getCursorScreenPoint?.()
  const activeDisplay = cursorPoint ? screen.getDisplayNearestPoint?.(cursorPoint) : undefined
  const primary =
    (activeDisplay && sources.find((s) => s.display_id === String(activeDisplay.id))) ??
    sources.find((s) => s.display_id !== '') ??
    sources[0]
  if (!primary) throw new Error('无可用屏幕')
  lastShotAt = Date.now()
  return `data:image/png;base64,${primary.thumbnail.toPNG().toString('base64')}`
}

const PRIVACY_BLOCKED_SCREEN_TEXT = '当前前台窗口属于隐私保护范围，已跳过屏幕截图。'

/** 同一时刻只拍一张，并发调用共用这次结果 */
export async function handleScreenshot(): Promise<string> {
  if (isForegroundExcluded()) return PRIVACY_BLOCKED_SCREEN_TEXT
  const task = shooting ?? (shooting = captureFrame())
  try {
    return `${SCREENSHOT_MARKER}${await task}`
  } finally {
    if (shooting === task) shooting = null
  }
}

/** 回看一段时间：优先读常驻视频流拼图；没有可回放的画面时退回此刻一帧，并标明只有一帧 */
export async function handleLookScreen(seconds: number): Promise<string> {
  if (isForegroundExcluded()) return PRIVACY_BLOCKED_SCREEN_TEXT
  if (isScreenWatchEnabled()) {
    const shot = await lookAtScreen(seconds * 1000)
    if (shot) return `${SCREEN_SHEET_MARKER}${shot.png}`
  }
  return `${SCREEN_FALLBACK_MARKER}${await captureFrame()}`
}

function fileSearchRoots(): string[] {
  const cfg = readConfig().tools
  const extra = Array.isArray(cfg.fileSearchDirs) ? cfg.fileSearchDirs : []
  const defaults = [
    app.getPath('documents'),
    app.getPath('downloads'),
    app.getPath('desktop'),
  ]
  return [...new Set([...defaults, ...extra].filter((d) => d))]
}

async function handleLocalFileSearch(query: string, maxResults: number): Promise<string> {
  const hasGlob = /[*?]/.test(query)
  const pattern = hasGlob ? query : `**/*${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}*`
  const results: string[] = []
  for (const root of fileSearchRoots()) {
    if (results.length >= maxResults) break
    const found = await fg(pattern, {
      cwd: root,
      deep: 6,
      onlyFiles: true,
      caseSensitiveMatch: false,
      suppressErrors: true,
      ignore: ['**/node_modules/**', '**/.git/**', '**/$RECYCLE.BIN/**'],
    })
    for (const f of found) {
      if (results.length >= maxResults) break
      results.push(path.join(root, f))
    }
  }
  if (results.length === 0) return `未找到匹配「${sanitizeWebText(query, 100)}」的文件`
  return `找到 ${results.length} 个文件：\n${results.join('\n')}`
}

interface BingResult {
  title: string
  url: string
  snippet: string
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]{0,300}>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&ensp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => {
      try {
        return String.fromCodePoint(Number(n))
      } catch {
        return ''
      }
    })
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function tagText(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'))
  return stripTags(match?.[1] ?? '')
}

/** Bing RSS 比 HTML 结果页稳定：结构固定，不依赖 h2 排版 */
export function parseBingRss(xml: string): BingResult[] {
  const results: BingResult[] = []
  const seen = new Set<string>()
  const itemRe = /<item>([\s\S]*?)<\/item>/gi
  let m: RegExpExecArray | null
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1] ?? ''
    const url = tagText(block, 'link')
    const title = tagText(block, 'title')
    if (!url || !title || seen.has(url)) continue
    seen.add(url)
    results.push({ url, title, snippet: tagText(block, 'description').slice(0, MAX_SNIPPET_CHARS) })
  }
  return results.slice(0, 10)
}

function resolveDuckDuckGoUrl(raw: string): string {
  const absolute = raw.startsWith('//') ? `https:${raw}` : raw
  try {
    const parsed = new URL(absolute)
    const target = parsed.searchParams.get('uddg')
    return target ? decodeURIComponent(target) : absolute
  } catch {
    return absolute
  }
}

export function parseDuckDuckGo(html: string): BingResult[] {
  const results: BingResult[] = []
  const seen = new Set<string>()
  const linkRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  let m: RegExpExecArray | null
  while ((m = linkRe.exec(html)) !== null) {
    const url = resolveDuckDuckGoUrl(m[1] ?? '')
    const title = stripTags(m[2] ?? '')
    if (!url || !title || seen.has(url)) continue
    seen.add(url)
    const rest = html.slice(m.index + m[0].length, m.index + m[0].length + 4000)
    const snippetMatch = rest.match(/<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i)
    results.push({
      url,
      title,
      snippet: stripTags(snippetMatch?.[1] ?? '').slice(0, MAX_SNIPPET_CHARS),
    })
  }
  return results.slice(0, 10)
}

export function parseSo360(html: string): BingResult[] {
  const results: BingResult[] = []
  const seen = new Set<string>()
  const h3Re = /<h3[^>]*>([\s\S]*?)<\/h3>/gi
  let m: RegExpExecArray | null
  while ((m = h3Re.exec(html)) !== null) {
    const block = m[1] ?? ''
    const linkMatch = block.match(/<a[^>]*>/i)
    if (!linkMatch) continue
    const tag = linkMatch[0]
    const dataUrl = tag.match(/data-mdurl="([^"]+)"/i)?.[1]
    const href = tag.match(/href="([^"]+)"/i)?.[1]
    const url = dataUrl || href || ''
    const title = stripTags(block.replace(/<a[^>]*>/i, '').replace(/<\/a>/i, ''))
    if (!url || !title || seen.has(url)) continue
    seen.add(url)
    const rest = html.slice(m.index + m[0].length, m.index + m[0].length + 4000)
    const snippetMatch = rest.match(/<p[^>]*class="[^"]*res-desc[^"]*"[^>]*>([\s\S]*?)<\/p>/i)
    results.push({
      url,
      title,
      snippet: stripTags(snippetMatch?.[1] ?? '').slice(0, MAX_SNIPPET_CHARS),
    })
  }
  return results.slice(0, 10)
}

const SEARCH_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

async function duckduckgoSearch(query: string): Promise<BingResult[]> {
  const res = await withRetry(
    () =>
      fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
        headers: { 'User-Agent': SEARCH_UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
        signal: AbortSignal.timeout(15_000),
      }),
    1,
  )
  if (!res.ok) throw new Error(`DuckDuckGo HTTP ${res.status}`)
  return parseDuckDuckGo(await res.text())
}

async function bingRssSearch(query: string): Promise<BingResult[]> {
  const res = await withRetry(
    () =>
      fetch(
        `https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss&setlang=zh-hans&mkt=zh-CN`,
        {
          headers: { 'User-Agent': SEARCH_UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
          signal: AbortSignal.timeout(15_000),
        },
      ),
    1,
  )
  if (!res.ok) throw new Error(`必应 RSS HTTP ${res.status}`)
  return parseBingRss(await res.text())
}

async function soSearch(query: string): Promise<BingResult[]> {
  const res = await withRetry(
    () =>
      fetch(`https://www.so.com/s?q=${encodeURIComponent(query)}`, {
        headers: { 'User-Agent': SEARCH_UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
        signal: AbortSignal.timeout(15_000),
      }),
    1,
  )
  if (!res.ok) throw new Error(`360 搜索 HTTP ${res.status}`)
  return parseSo360(await res.text())
}

/** 免 key 本地搜索：DDG + Bing RSS 并发合并，失败再用 360；不依赖任何搜索 API */
async function localSearch(query: string): Promise<BingResult[]> {
  const [ddg, bing] = await Promise.allSettled([duckduckgoSearch(query), bingRssSearch(query)])
  const merged: BingResult[] = []
  const seen = new Set<string>()
  for (const result of [ddg, bing]) {
    if (result.status !== 'fulfilled') continue
    for (const item of result.value) {
      if (seen.has(item.url)) continue
      seen.add(item.url)
      merged.push(item)
    }
  }
  if (merged.length > 0) return merged.slice(0, 10)
  try {
    return await soSearch(query)
  } catch {
    return []
  }
}

async function tavilySearch(query: string, key: string): Promise<BingResult[]> {
  const res = await withRetry(
    () =>
      fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: key, query, max_results: 8 }),
        signal: AbortSignal.timeout(20_000),
      }),
    1,
  )
  if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`)
  const data = (await res.json()) as { results?: Array<{ title?: string; url?: string; content?: string }> }
  return (data.results ?? []).map((r) => ({
    title: String(r.title ?? ''),
    url: String(r.url ?? ''),
    snippet: String(r.content ?? '').slice(0, MAX_SNIPPET_CHARS),
  }))
}

export async function handleWebSearch(query: string): Promise<string> {
  const key = query.trim().replace(/\s+/g, ' ').toLowerCase()
  const cached = searchCache.get(key)
  if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) {
    return `${cached.text}\n\n[同一查询刚刚搜过，结果未变；不要重复搜索。换更具体的关键词，或直接基于已有结果回答。]`
  }

  const cfg = readConfig().tools.webSearch
  let results: BingResult[]
  if (cfg.provider === 'tavily' && cfg.tavilyKey) {
    results = await tavilySearch(query, cfg.tavilyKey)
  } else {
    // local/bing 都走免 key 多引擎；bing 是旧配置兼容值
    results = await localSearch(query)
  }
  if (results.length === 0) {
    return '搜索无结果：必应返回了页面但未解析出常规结果（可能被风控或页面结构变化）。可稍后重试，或在设置→环境中切换 Tavily 搜索源。'
  }
  const text = wrapWebContent(
    `web_search: ${query}`,
    results.map((r) => ({ text: `标题: ${r.title}\n链接: ${r.url}\n摘要: ${r.snippet}` })),
  )
  searchCache.set(key, { at: Date.now(), text })
  if (searchCache.size > SEARCH_CACHE_MAX) {
    const oldest = searchCache.keys().next().value
    if (oldest) searchCache.delete(oldest)
  }
  return text
}

async function handleReadWebPage(url: string): Promise<string> {
  // https 约束由 schemas.readWebPageSchema 的 refine 保证
  const res = await withRetry(
    () => fetch(`https://r.jina.ai/${url}`, { signal: AbortSignal.timeout(30_000) }),
    1,
  )
  if (!res.ok) throw new Error(`网页读取 HTTP ${res.status}`)
  const text = await res.text()
  return wrapWebContent(`web_page: ${url}`, [{ text }])
}

const RECALL_CHAR_CAP = 1200

async function handleRecallMemory(
  query: string,
  from?: string,
  to?: string,
  sessionRoleId?: string,
): Promise<string> {
  const roleId = sessionRoleId || readConfig().activeRoleId
  if (!roleId) throw new Error('当前没有激活角色')
  const fromTs = from ? Date.parse(from) : NaN
  const toTs = to ? Date.parse(to) : NaN
  const range = Number.isFinite(fromTs) && Number.isFinite(toTs) ? { fromTs, toTs } : undefined
  const [block, verbatim] = await Promise.all([
    getMemoryBlock(roleId, query, true, RECALL_CHAR_CAP),
    recallVerbatim(roleId, query, 1500, range),
  ])
  const parts = [block, verbatim].filter((part): part is string => Boolean(part))
  return parts.length ? parts.join('\n\n') : '没有找到相关的长期记忆'
}

const SCENE_ATTACHMENT_RE = /opengal:\/\/self-attachments\/([^"'\s\\\]]+)/g
const SCENE_MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
}

function extractAttachmentUrlsFromRow(row: {
  content: string
  attachments_json?: string | null
}): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const scan = (raw?: string | null): void => {
    if (!raw || !raw.includes(SELF_ATTACHMENT_PREFIX)) return
    for (const match of raw.matchAll(SCENE_ATTACHMENT_RE)) {
      const url = match[1] ? `${SELF_ATTACHMENT_PREFIX}${match[1]}` : ''
      if (url && !seen.has(url)) {
        seen.add(url)
        out.push(url)
      }
    }
  }
  scan(row.attachments_json)
  scan(row.content)
  return out
}

async function handleRecallScene(
  query: string,
  from?: string,
  to?: string,
  sessionRoleId?: string,
): Promise<string> {
  const cfg = readConfig()
  const roleId = sessionRoleId || cfg.activeRoleId
  if (!roleId) throw new Error('当前没有激活角色')

  await memoryDbReady()
  const fromTs = from ? Date.parse(from) : NaN
  const rawToTs = to ? Date.parse(to) : NaN
  const toTs =
    Number.isFinite(rawToTs) && to && to.trim().length === 10
      ? rawToTs + 86_399_999
      : rawToTs
  const range = Number.isFinite(fromTs) && Number.isFinite(toTs) ? { fromTs, toTs } : undefined

  const rows = searchMessages(roleId, query, {
    roomId: 'witness',
    limit: 10,
    radius: 0,
    ...(range ?? {}),
  })
  if (rows.length === 0) return '没有找到当时的画面'

  const canSendImage = cfg.llm.multimodal !== false
  if (canSendImage) {
    for (const row of rows) {
      const urls = extractAttachmentUrlsFromRow(row)
      for (const url of urls) {
        const abs = resolveRoleAttachmentPath(roleId, url)
        if (!abs || !fs.existsSync(abs)) continue
        try {
          const bytes = await fs.promises.readFile(abs)
          const ext = path.extname(abs).slice(1).toLowerCase()
          const mime = SCENE_MIME_BY_EXT[ext] ?? 'image/jpeg'
          const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`
          const text = visibleMessageText(row.content).replace(/\s*\[图片\]/g, '').trim()
          return text ? `${text}\n${SCENE_RECALL_MARKER}${dataUrl}` : `${SCENE_RECALL_MARKER}${dataUrl}`
        } catch {
          // 读取失败继续尝试下一张
        }
      }
    }
  }

  const textLines = rows
    .slice(0, 4)
    .map((r) => visibleMessageText(r.content).replace(/\s*\[图片\]/g, '').trim())
    .filter(Boolean)
  return textLines.length > 0 ? textLines.join('\n') : '没有找到当时的画面'
}

export function registerBuiltinTools(): void {
  const tools: DefinedTool[] = [
    defineTool(
      {
        name: 'screenshot',
        description:
          '拍摄用户当前屏幕截图并返回图片，让你直接看到用户正在看的桌面画面。当用户提到屏幕内容、界面报错、当前代码、正在看的网页、画作、游戏画面，或说「看看这个」「帮我看下」「你能看到我的屏幕吗」等需要视觉画面的语境时使用。',
        schema: screenshotSchema,
        permission: 'screenCapture',
        requiresVision: true,
      },
      async () => handleScreenshot(),
    ),
    defineTool(
      {
        name: 'look_screen',
        description:
          '回看最近一段时间的连续屏幕画面（拼图），或在需要了解刚才发生了什么操作时使用。若只想看此刻屏幕，用 screenshot 更轻量。',
        schema: lookScreenSchema,
        permission: 'screenCapture',
        requiresVision: true,
      },
      async (args) => handleLookScreen(args.seconds),
    ),
    defineTool(
      {
        name: 'local_file_search',
        description:
          '按文件名在用户的文档/下载/桌面目录搜索文件（只读，不读取文件内容）。query 支持文件名关键词或 glob 通配符（* ?）。',
        schema: localFileSearchSchema,
        permission: 'fileSearch',
      },
      async (args) => handleLocalFileSearch(args.query, args.maxResults),
    ),
    defineTool(
      {
        name: 'web_search',
        description:
          '联网搜索。返回带标题、链接、摘要的结果列表。用户问时效性问题或你不确定的事实时使用。搜索专有名词时带上上下文（例如 DeepSeek Super-agent，而不是 Super Agent）；两次结果都不相关就停下来问用户要链接，不要连续换词硬搜。',
        schema: webSearchSchema,
        permission: 'webAccess',
      },
      async (args) => handleWebSearch(args.query),
    ),
    defineTool(
      {
        name: 'read_web_page',
        description: '读取一个网页的正文内容（转成纯文本）。配合 web_search 的链接使用，逐次读取。',
        schema: readWebPageSchema,
        permission: 'webAccess',
      },
      async (args) => handleReadWebPage(args.url),
    ),
    defineTool(
      {
        name: 'recall_memory',
        description:
          '检索长期记忆（过去的事实、约定、偏好、共同经历）和相关历史原话。用户提到"以前/上次/你还记得"、或问某句话具体怎么说的时使用。记忆简报只是索引，问具体原话、时间、顺序时必须调用本工具查证。返回记忆片段，以及带时间戳和相邻对话的原话；用户限定时间段时用 from/to 传入日期。',
        schema: recallMemorySchema,
        permission: 'roleActions',
      },
      async (args, ctx) => handleRecallMemory(args.query, args.from, args.to, ctx?.roleId),
    ),
    defineTool(
      {
        name: 'recall_scene',
        description:
          '回看之前陪伴见证时保存下来的历史屏幕画面与记录。当用户问起之前玩游戏、看视频或做事时屏幕上的具体画面、选项或细节，需要重新看当时的截图时使用。',
        schema: recallSceneSchema,
        permission: 'roleActions',
      },
      async (args, ctx) => handleRecallScene(args.query, args.from, args.to, ctx?.roleId),
    ),
    actTool,
    changeOutfitTool,
  ]
  for (const tool of tools) {
    registerTool(tool.def, tool.handle, tool.binding ?? { permission: 'roleActions' })
  }
  logBus.info('tools', `内置工具已注册: ${tools.length} 项`)
}
