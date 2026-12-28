import type { MessageRow, MessageSearchOptions } from '../model/types'
import { openRoleDb, type RoleDbHandle } from '../db/core'

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/

export function searchTokens(text: string): string[] {
  const parts = text.match(/[\u3400-\u9fff\uf900-\ufaff]+|[A-Za-z0-9]+/g) ?? []
  const tokens: string[] = []
  for (const part of parts) {
    if (CJK_RE.test(part)) {
      if (part.length === 1) tokens.push(part)
      for (let i = 0; i + 1 < part.length; i++) tokens.push(part.slice(i, i + 2))
    } else {
      tokens.push(part.toLowerCase())
    }
  }
  return [...new Set(tokens)]
}

export function visibleMessageText(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return raw
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (typeof parsed === 'string') return parsed
    if (Array.isArray(parsed)) {
      return parsed
        .map((part) => {
          if (!part || typeof part !== 'object') return ''
          if ('text' in part) {
            const t = (part as { text?: unknown }).text
            return typeof t === 'string' ? t : ''
          }
          if ('image_url' in part) return '[图片]'
          return ''
        })
        .filter(Boolean)
        .join(' ')
    }
    if (!parsed || typeof parsed !== 'object') return raw
    const content = (parsed as { content?: unknown }).content
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
      return content
        .map((part) => {
          if (!part || typeof part !== 'object') return ''
          if ('text' in part) {
            const t = (part as { text?: unknown }).text
            return typeof t === 'string' ? t : ''
          }
          if ('image_url' in part) return '[图片]'
          return ''
        })
        .filter(Boolean)
        .join(' ')
    }
    return raw
  } catch {
    return raw
  }
}

export function indexMessage(handle: RoleDbHandle, id: number, content: string): void {
  handle.port.run('DELETE FROM messages_fts WHERE rowid = ?', [id])
  handle.port.run('INSERT INTO messages_fts(rowid, message_id, tokens) VALUES(?, ?, ?)', [
    id,
    id,
    searchTokens(visibleMessageText(content)).join(' '),
  ])
}

export const MESSAGE_COLUMNS =
  'id, room_id, role, speaker_id, speaker_name, content, attachments_json, raw_performance, emotion, voice_rel_path, voice_duration_ms, ts, archived, kind, client_id, translation, translation_lang'

export interface RawMessageRow {
  id: number
  room_id?: string
  role: string
  speaker_id?: string | null
  speaker_name?: string | null
  content: string
  attachments_json?: string | null
  raw_performance?: string | null
  emotion?: string | null
  voice_rel_path?: string | null
  voice_duration_ms?: number | null
  ts: number
  archived: number
  kind?: string
  client_id?: string | null
  translation?: string | null
  translation_lang?: string | null
}

export function toMessageRow(roleId: string, row: RawMessageRow): MessageRow {
  return {
    id: row.id,
    role_id: roleId,
    ...(row.room_id !== undefined ? { room_id: row.room_id } : {}),
    role: row.role,
    ...(row.speaker_id !== undefined ? { speaker_id: row.speaker_id } : {}),
    ...(row.speaker_name !== undefined ? { speaker_name: row.speaker_name } : {}),
    content: row.content,
    ...(row.attachments_json !== undefined ? { attachments_json: row.attachments_json } : {}),
    ...(row.raw_performance !== undefined ? { raw_performance: row.raw_performance } : {}),
    ...(row.emotion !== undefined ? { emotion: row.emotion } : {}),
    ...(row.voice_rel_path !== undefined ? { voice_rel_path: row.voice_rel_path } : {}),
    ...(row.voice_duration_ms !== undefined ? { voice_duration_ms: row.voice_duration_ms } : {}),
    ts: row.ts,
    archived: row.archived,
    ...(row.kind !== undefined ? { kind: row.kind } : {}),
    ...(row.client_id !== undefined ? { client_id: row.client_id } : {}),
    ...(row.translation !== undefined ? { translation: row.translation } : {}),
    ...(row.translation_lang !== undefined ? { translation_lang: row.translation_lang } : {}),
  }
}

function escapeLike(term: string): string {
  const out: string[] = ['%']
  for (const ch of term) {
    if (ch === '%' || ch === '_' || ch === '!') out.push('!', ch)
    else out.push(ch)
  }
  out.push('%')
  return out.join('')
}

function expandNeighbors(
  handle: RoleDbHandle,
  roleId: string,
  hits: MessageRow[],
  radius: number,
  fromTs?: number,
  toTs?: number,
  roomId?: string,
): MessageRow[] {
  const range = fromTs !== undefined && toTs !== undefined
  const roomSql = roomId ? ' AND room_id = ?' : ''
  const rangeSql = range ? ' AND ts >= ? AND ts <= ?' : ''
  const extraParams: Array<string | number> = [
    ...(roomId ? [roomId] : []),
    ...(range ? [fromTs as number, toTs as number] : []),
  ]
  const found = new Map<number, MessageRow>()
  for (const hit of hits) {
    const id = hit.id as number
    found.set(id, hit)
    if (radius <= 0) continue
    const before = handle.port
      .query<RawMessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE archived < 2 AND id < ?${roomSql}${rangeSql} ORDER BY id DESC LIMIT ?`,
        [id, ...extraParams, radius],
      )
      .map((r) => toMessageRow(roleId, r))
    const after = handle.port
      .query<RawMessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE archived < 2 AND id > ?${roomSql}${rangeSql} ORDER BY id ASC LIMIT ?`,
        [id, ...extraParams, radius],
      )
      .map((r) => toMessageRow(roleId, r))
    for (const row of [...before, ...after]) found.set(row.id as number, row)
  }
  return [...found.values()].sort((a, b) => a.ts - b.ts || (a.id ?? 0) - (b.id ?? 0))
}

export function searchMessages(
  roleId: string,
  query: string,
  opts: MessageSearchOptions = {},
): MessageRow[] {
  const terms = query.trim().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return []
  const handle = openRoleDb(roleId)
  const limit = opts.limit ?? 3
  const radius = opts.radius ?? 1
  const roomId = opts.roomId
  const range = opts.fromTs !== undefined && opts.toTs !== undefined
  const filterParams: Array<string | number> = [
    ...(roomId ? [roomId] : []),
    ...(range ? [opts.fromTs as number, opts.toTs as number] : []),
  ]
  const hits: MessageRow[] = []

  const tokens = searchTokens(query)
  if (tokens.length > 0) {
    const match = tokens.map((token) => `"${token.replace(/"/g, '""')}"`).join(' OR ')
    const found = handle.port.query<RawMessageRow>(
      `SELECT m.id, m.room_id, m.role, m.speaker_id, m.speaker_name, m.content, m.attachments_json, m.raw_performance, m.emotion, m.voice_rel_path, m.voice_duration_ms, m.ts, m.archived, m.kind, m.client_id, m.translation, m.translation_lang
       FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid
       WHERE m.archived < 2 AND messages_fts MATCH ?${roomId ? ' AND m.room_id = ?' : ''}${range ? ' AND m.ts >= ? AND m.ts <= ?' : ''}
       ORDER BY bm25(messages_fts) LIMIT ?`,
      [match, ...filterParams, limit],
    )
    for (const row of found) {
      if (terms.every((term) => visibleMessageText(String(row.content)).includes(term))) {
        hits.push(toMessageRow(roleId, row))
      }
    }
  }

  if (hits.length === 0) {
    const whereTerms = terms.map(() => "content LIKE ? ESCAPE '!'").join(' AND ')
    const fallback = handle.port
      .query<RawMessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages
         WHERE archived < 2 AND ${whereTerms}${roomId ? ' AND room_id = ?' : ''}${range ? ' AND ts >= ? AND ts <= ?' : ''}
         ORDER BY ts DESC LIMIT ?`,
        [...terms.map(escapeLike), ...filterParams, limit],
      )
      .map((r) => toMessageRow(roleId, r))
    hits.push(...fallback)
  }

  return expandNeighbors(handle, roleId, hits, radius, opts.fromTs, opts.toTs, roomId)
}
