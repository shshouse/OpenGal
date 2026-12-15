import { protocol } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { CUSTOM_SCHEME, modUrlToAbsPath } from '../infra/paths'

const MIME_MAP: Record<string, string> = {
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.moc3': 'application/octet-stream',
  '.skel': 'application/octet-stream',
  '.atlas': 'text/plain',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg; codecs=opus',
  '.webm': 'audio/webm',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.txt': 'text/plain',
}

function mimeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  return MIME_MAP[ext] ?? 'application/octet-stream'
}

export function registerModProtocolSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: CUSTOM_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        bypassCSP: true,
        stream: true,
        corsEnabled: true,
      },
    },
  ])
}

export function registerModProtocolHandler(): void {
  protocol.handle(CUSTOM_SCHEME, async (request) => {
    const absPath = modUrlToAbsPath(request.url)
    if (!absPath) {
      return new Response('Invalid path', { status: 400 })
    }
    if (!fs.existsSync(absPath)) {
      return new Response('Not found', { status: 404 })
    }
    const body = fs.readFileSync(absPath)
    const total = body.byteLength
    const contentType = mimeFromPath(absPath)
    const rangeHeader = request.headers.get('range')

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
      if (match) {
        const start = match[1] ? Number(match[1]) : 0
        const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1
        if (start >= 0 && start <= end && start < total) {
          const slice = body.subarray(start, end + 1)
          return new Response(slice, {
            status: 206,
            headers: {
              'Content-Type': contentType,
              'Content-Length': String(slice.byteLength),
              'Content-Range': `bytes ${start}-${end}/${total}`,
              'Accept-Ranges': 'bytes',
              'Access-Control-Allow-Origin': '*',
            },
          })
        }
      }
    }

    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
      },
    })
  })
}
