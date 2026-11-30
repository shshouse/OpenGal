import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { BrowserWindow, desktopCapturer, ipcMain } from 'electron'
import { AUTOMATION_COMMAND, AUTOMATION_RESULT } from '@shared/app/automation'
import { getRecentLogs, logBus } from '../infra/logBus'
import { getDataRoot } from '../infra/paths'
import { executeTool } from '../tools'
import { listOwnedRoleCards } from '../role/cardLoader'
import { readConfig } from '../config/store'
import { getMemoryBlock } from '../memory'

interface PendingCall {
  resolve: (data: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

const pending = new Map<string, PendingCall>()
let server: http.Server | null = null

function requestRenderer(kind: 'say' | 'state', payload?: Record<string, unknown>): Promise<unknown> {
  // 主窗口、相伴窗口都可能挂载了同一套渲染代码；广播后取第一个回执
  const windows = BrowserWindow.getAllWindows().filter(
    (win) => !win.isDestroyed() && !win.webContents.isLoading(),
  )
  if (windows.length === 0) return Promise.reject(new Error('没有可用窗口'))
  const id = randomUUID()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('渲染进程没有响应'))
    }, 20_000)
    pending.set(id, { resolve, reject, timer })
    for (const win of windows) win.webContents.send(AUTOMATION_COMMAND, id, kind, payload)
    logBus.info('automation', `命令 ${kind} 已发送到 ${windows.length} 个窗口`)
  })
}

interface JsonResult {
  status: number
  body: unknown
}

async function route(
  method: string,
  pathname: string,
  query: URLSearchParams,
  body: Record<string, unknown>,
): Promise<JsonResult> {
  if (method === 'GET' && pathname === '/health') {
    return { status: 200, body: { ok: true, pid: process.pid } }
  }

  if (method === 'GET' && pathname === '/logs') {
    const limit = Math.min(1000, Math.max(1, Number(query.get('limit') ?? 200)))
    return { status: 200, body: { logs: getRecentLogs(limit) } }
  }

  if (method === 'GET' && pathname === '/state') {
    return { status: 200, body: await requestRenderer('state') }
  }

  if (method === 'GET' && pathname === '/roles') {
    return {
      status: 200,
      body: {
        activeRoleId: readConfig().activeRoleId ?? null,
        roles: listOwnedRoleCards().map((card) => ({
          id: card.id,
          name: card.displayName || card.name,
          mode: card.mode ?? null,
        })),
      },
    }
  }

  if (method === 'GET' && pathname === '/screenshot') {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1280, height: 1280 },
    })
    const primary = sources.find((source) => source.display_id !== '') ?? sources[0]
    if (!primary) return { status: 500, body: { error: '没有可捕获的屏幕' } }
    return {
      status: 200,
      body: { source: primary.name, image: primary.thumbnail.toPNG().toString('base64') },
    }
  }

  if (method === 'POST' && pathname === '/say') {
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text) return { status: 400, body: { error: 'text 不能为空' } }
    return { status: 200, body: await requestRenderer('say', { text }) }
  }

  if (method === 'POST' && pathname === '/tool') {
    const name = typeof body.name === 'string' ? body.name : ''
    if (!name) return { status: 400, body: { error: 'name 不能为空' } }
    const args = body.args && typeof body.args === 'object' ? body.args : {}
    const result = await executeTool(name, JSON.stringify(args))
    return { status: 200, body: { result } }
  }

  if (method === 'GET' && pathname === '/memory') {
    const state = (await requestRenderer('state')) as { activeRoleId?: string | null }
    const roleId = query.get('roleId') ?? state.activeRoleId ?? ''
    if (!roleId) return { status: 400, body: { error: '没有激活角色' } }
    const context = query.get('context') ?? undefined
    const block = await getMemoryBlock(roleId, context, true)
    return { status: 200, body: { roleId, block } }
  }

  return { status: 404, body: { error: `未知接口: ${method} ${pathname}` } }
}

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 1_000_000) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) return resolve({})
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as unknown
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {})
      } catch {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

export interface MainWindowFactory {
  createMainWindow: () => unknown
}

function hasMainWindow(): boolean {
  return BrowserWindow.getAllWindows().some(
    (win) => !win.isDestroyed() && !win.webContents.getURL().includes('#mate'),
  )
}

export function startAutomationServer(windows?: MainWindowFactory): void {
  if (process.env.OPENGAL_AUTOMATION !== '1' || server) return

  // 只开了相伴窗时，自动化命令没有管线可驱动；补一个主窗口
  if (windows && !hasMainWindow()) {
    try {
      windows.createMainWindow()
      logBus.info('automation', '自动化模式补建主窗口')
    } catch (err) {
      logBus.warn('automation', `补建主窗口失败: ${String(err)}`)
    }
  }

  // 允许外部注入 token（CI/本地测试）；没有注入时生成并写入 data/automation.json
  const injectedToken = process.env.OPENGAL_AUTOMATION_TOKEN
  const token = injectedToken || randomUUID()
  ipcMain.on(AUTOMATION_RESULT, (_event, id: unknown, result: unknown) => {
    if (typeof id !== 'string') return
    const entry = pending.get(id)
    if (!entry) return
    pending.delete(id)
    clearTimeout(entry.timer)
    const value = (result ?? {}) as { ok?: boolean; data?: unknown; error?: string }
    if (value.ok) entry.resolve(value.data)
    else entry.reject(new Error(value.error ?? '渲染进程返回失败'))
  })

  server = http.createServer((req, res) => {
    const respond = (status: number, payload: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(payload))
    }

    if (req.headers.authorization !== `Bearer ${token}`) {
      respond(401, { error: 'token 不正确' })
      return
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1')

    // 事件流：外部工具可以订阅日志，而不是轮询
    if ((req.method ?? 'GET') === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      res.write(': connected\n\n')
      let last = Date.now()
      const timer = setInterval(() => {
        const fresh = getRecentLogs(400).filter((entry) => entry.timestamp > last)
        if (fresh.length === 0) return
        const newest = fresh[fresh.length - 1]
        if (newest) last = newest.timestamp
        for (const entry of fresh) res.write(`data: ${JSON.stringify(entry)}\n\n`)
      }, 400)
      req.on('close', () => clearInterval(timer))
      return
    }

    readBody(req)
      .then((body) => route(req.method ?? 'GET', url.pathname, url.searchParams, body))
      .then((result) => respond(result.status, result.body))
      .catch((err: unknown) => respond(500, { error: err instanceof Error ? err.message : String(err) }))
  })

  const port = Number(process.env.OPENGAL_AUTOMATION_PORT ?? 0)
  server.listen(Number.isFinite(port) ? port : 0, '127.0.0.1', () => {
    const address = server?.address()
    const actual = address && typeof address === 'object' ? address.port : 0
    const file = path.join(getDataRoot(), 'automation.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(
      file,
      JSON.stringify({ port: actual, pid: process.pid, ...(injectedToken ? {} : { token }) }, null, 2),
    )
    logBus.info('automation', `自动化接口已开启 http://127.0.0.1:${actual}，token 见 data/automation.json`)
  })
}
