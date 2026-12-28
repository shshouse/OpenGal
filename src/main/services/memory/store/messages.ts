import type { ChatMessage } from '@shared/types'
import { openRoleDb } from '../db/core'
import { hydrateRoleMessageUrls, resolveRoleVoiceUrl } from '../../infra/media'
import { indexMessage, MESSAGE_COLUMNS, toMessageRow, visibleMessageText, type RawMessageRow } from './search'
import { writeRoleSummaryCache } from './roleState'
import type { MemoryRow, MessageRow } from '../model/types'

const INSERT_COLS = `room_id, role, speaker_id, speaker_name, content, attachments_json, raw_performance, emotion, voice_rel_path, voice_duration_ms, ts, archived, kind, client_id, translation, translation_lang`

function extractAttachmentsJson(content: unknown): string | null {
  if (!Array.isArray(content)) return null
  const urls: string[] = []
  for (const part of content) {
    if (part && typeof part === 'object' && 'image_url' in part) {
      const img = (part as { image_url?: { url?: unknown } }).image_url
      if (typeof img?.url === 'string' && img.url) urls.push(img.url)
    }
  }
  return urls.length > 0 ? JSON.stringify(urls) : null
}

function serializeChatContent(item: {
  role: string
  content?: unknown
  tool_calls?: unknown
  tool_call_id?: unknown
  name?: unknown
}): { contentText: string; attachmentsJson: string | null } {
  if (item.tool_calls || item.tool_call_id) {
    return {
      contentText: JSON.stringify({
        role: item.role,
        content: item.content ?? '',
        ...(item.tool_calls ? { tool_calls: item.tool_calls } : {}),
        ...(item.tool_call_id ? { tool_call_id: item.tool_call_id } : {}),
        ...(item.name ? { name: item.name } : {}),
      }),
      attachmentsJson: extractAttachmentsJson(item.content),
    }
  }
  if (typeof item.content === 'string') {
    return { contentText: item.content, attachmentsJson: null }
  }
  if (Array.isArray(item.content)) {
    return {
      contentText: JSON.stringify(item.content),
      attachmentsJson: extractAttachmentsJson(item.content),
    }
  }
  return { contentText: JSON.stringify(item), attachmentsJson: null }
}

export function messageRowToChatMessage(roleId: string, row: MessageRow): ChatMessage {
  const voiceUrl = resolveRoleVoiceUrl(roleId, row.voice_rel_path)
  const metaFields: Partial<ChatMessage> = {
    ...(typeof row.id === 'number' ? { dbId: row.id } : {}),
    ...(typeof row.ts === 'number' ? { ts: row.ts } : {}),
    ...(row.room_id ? { roomId: row.room_id } : {}),
    ...(row.speaker_id ? { speakerId: row.speaker_id } : {}),
    ...(row.speaker_name ? { speakerName: row.speaker_name } : {}),
    ...(row.emotion ? { emotion: row.emotion } : {}),
    ...(row.raw_performance ? { rawPerformance: row.raw_performance } : {}),
    ...(row.voice_rel_path ? { voiceRelPath: row.voice_rel_path } : {}),
    ...(typeof row.voice_duration_ms === 'number' ? { voiceDurationMs: row.voice_duration_ms } : {}),
    ...(voiceUrl ? { voiceUrl } : {}),
    ...(row.client_id ? { clientId: row.client_id } : {}),
    ...(row.translation ? { translation: row.translation } : {}),
    ...(row.translation_lang ? { translationLang: row.translation_lang } : {}),
  }

  const trimmed = row.content.trim()
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (
        Array.isArray(parsed) &&
        parsed.every((part) => part && typeof part === 'object' && 'type' in (part as Record<string, unknown>))
      ) {
        return hydrateRoleMessageUrls(roleId, {
          role: row.role as ChatMessage['role'],
          content: parsed as ChatMessage['content'],
          ...metaFields,
        })
      }
    } catch {
      /* 普通以方括号开头的文本原样保留 */
    }
  } else if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        'role' in (parsed as Record<string, unknown>) &&
        'content' in (parsed as Record<string, unknown>)
      ) {
        return hydrateRoleMessageUrls(roleId, {
          ...(parsed as ChatMessage),
          ...metaFields,
        })
      }
    } catch {
      /* 普通以花括号开头的文本原样保留 */
    }
  }

  return hydrateRoleMessageUrls(roleId, {
    role: row.role as ChatMessage['role'],
    content: row.content,
    ...metaFields,
  })
}

export function listUnarchivedMessages(roleId: string, roomId = 'direct'): MessageRow[] {
  const handle = openRoleDb(roleId)
  return handle.port
    .query<RawMessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE room_id = ? AND archived = 0 ORDER BY ts, id`,
      [roomId],
    )
    .map((row) => toMessageRow(roleId, row))
}

export function replaceUnarchivedMessages(
  roleId: string,
  items: Array<Omit<MessageRow, 'id'> & { id?: number }>,
  roomId = 'direct',
): void {
  const handle = openRoleDb(roleId)
  handle.port.transaction(() => {
    handle.port.run('DELETE FROM messages WHERE room_id = ? AND archived = 0', [roomId])
    for (const item of items) {
      const rowRoom = item.room_id ?? roomId
      if (typeof item.id === 'number') {
        handle.port.run(
          `INSERT OR REPLACE INTO messages(id, ${INSERT_COLS})
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            item.id,
            rowRoom,
            item.role,
            item.speaker_id ?? null,
            item.speaker_name ?? null,
            item.content,
            item.attachments_json ?? null,
            item.raw_performance ?? null,
            item.emotion ?? null,
            item.voice_rel_path ?? null,
            item.voice_duration_ms ?? null,
            item.ts,
            item.archived,
            item.kind ?? 'chat',
            item.client_id ?? null,
            item.translation ?? null,
            item.translation_lang ?? null,
          ],
        )
        indexMessage(handle, item.id, item.content)
      } else {
        const info = handle.port.run(
          `INSERT OR IGNORE INTO messages(${INSERT_COLS})
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            rowRoom,
            item.role,
            item.speaker_id ?? null,
            item.speaker_name ?? null,
            item.content,
            item.attachments_json ?? null,
            item.raw_performance ?? null,
            item.emotion ?? null,
            item.voice_rel_path ?? null,
            item.voice_duration_ms ?? null,
            item.ts,
            item.archived,
            item.kind ?? 'chat',
            item.client_id ?? null,
            item.translation ?? null,
            item.translation_lang ?? null,
          ],
        )
        if (info.changes > 0) indexMessage(handle, info.lastInsertRowid, item.content)
      }
    }
  })
}

export function appendMessage(item: Omit<MessageRow, 'id'>): void {
  const handle = openRoleDb(item.role_id)
  handle.port.transaction(() => {
    const info = handle.port.run(
      `INSERT OR IGNORE INTO messages(${INSERT_COLS})
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.room_id ?? 'direct',
        item.role,
        item.speaker_id ?? null,
        item.speaker_name ?? null,
        item.content,
        item.attachments_json ?? null,
        item.raw_performance ?? null,
        item.emotion ?? null,
        item.voice_rel_path ?? null,
        item.voice_duration_ms ?? null,
        item.ts,
        item.archived,
        item.kind ?? 'chat',
        item.client_id ?? null,
        item.translation ?? null,
        item.translation_lang ?? null,
      ],
    )
    if (info.changes > 0) indexMessage(handle, info.lastInsertRowid, item.content)
  })
}

export function appendMissingMessages(
  roleId: string,
  items: Array<Omit<MessageRow, 'id'>>,
): number {
  const handle = openRoleDb(roleId)
  let inserted = 0
  handle.port.transaction(() => {
    for (const item of items) {
      if (item.client_id) {
        const byKey = handle.port.query(
          'SELECT 1 FROM messages WHERE client_id = ? LIMIT 1',
          [item.client_id],
        )
        if (byKey.length > 0) continue
      }
      const roomId = item.room_id ?? 'direct'
      const exists = handle.port.query(
        'SELECT 1 FROM messages WHERE room_id = ? AND role = ? AND content = ? AND ts = ? LIMIT 1',
        [roomId, item.role, item.content, item.ts],
      )
      if (exists.length > 0) continue
      const info = handle.port.run(
        `INSERT OR IGNORE INTO messages(${INSERT_COLS})
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          roomId,
          item.role,
          item.speaker_id ?? null,
          item.speaker_name ?? null,
          item.content,
          item.attachments_json ?? null,
          item.raw_performance ?? null,
          item.emotion ?? null,
          item.voice_rel_path ?? null,
          item.voice_duration_ms ?? null,
          item.ts,
          item.archived,
          item.kind ?? 'chat',
          item.client_id ?? null,
          item.translation ?? null,
          item.translation_lang ?? null,
        ],
      )
      if (info.changes > 0) {
        indexMessage(handle, info.lastInsertRowid, item.content)
        inserted++
      }
    }
  })
  return inserted
}

export function memoryEvidence(roleId: string, memoryId: string, limit = 5): MessageRow[] {
  const handle = openRoleDb(roleId)
  const found = handle.port.query<MemoryRow>('SELECT * FROM memories WHERE id = ?', [memoryId])
  const row = found[0]
  if (!row) return []

  const linked = handle.port
    .query<{ message_id: number }>(
      'SELECT message_id FROM memory_sources WHERE memory_id = ? ORDER BY message_id LIMIT ?',
      [memoryId, limit],
    )
    .map((item) => Number(item.message_id))
  const evidence = row.evidence ? (JSON.parse(row.evidence) as { messageIds?: unknown }) : null
  const ids =
    linked.length > 0
      ? linked
      : Array.isArray(evidence?.messageIds)
        ? evidence.messageIds.filter((id): id is number => typeof id === 'number').slice(0, limit)
        : []
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(', ')
    return handle.port
      .query<RawMessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id IN (${placeholders}) ORDER BY ts, id`,
        ids,
      )
      .map((r) => toMessageRow(roleId, r))
  }
  if (row.source_from !== null && row.source_to !== null) {
    return handle.port
      .query<RawMessageRow>(
        `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE archived < 2 AND ts >= ? AND ts <= ? ORDER BY ts, id LIMIT ?`,
        [row.source_from, row.source_to, limit],
      )
      .map((r) => toMessageRow(roleId, r))
  }
  return []
}

export function messagesInRange(
  roleId: string,
  fromTs: number,
  toTs: number,
  limit = 6,
  roomId?: string,
): MessageRow[] {
  const handle = openRoleDb(roleId)
  const roomSql = roomId ? ' AND room_id = ?' : ''
  const params = roomId ? [roomId, fromTs, toTs, limit] : [fromTs, toTs, limit]
  return handle.port
    .query<RawMessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE archived < 2${roomSql} AND ts >= ? AND ts <= ? ORDER BY ts, id LIMIT ?`,
      params,
    )
    .map((r) => toMessageRow(roleId, r))
}

export function listRoomMessagesAfter(
  roleId: string,
  roomId: string,
  afterTs: number,
  limit = 200,
): MessageRow[] {
  const handle = openRoleDb(roleId)
  return handle.port
    .query<RawMessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE room_id = ? AND archived < 2 AND ts > ? ORDER BY ts, id LIMIT ?`,
      [roomId, afterTs, Math.max(1, limit)],
    )
    .map((r) => toMessageRow(roleId, r))
}

export function saveChatMessages(
  roleId: string,
  items: Array<{
    role: string
    content?: unknown
    roomId?: string
    kind?: string
    speakerId?: string
    speakerName?: string
    emotion?: string
    rawPerformance?: string
    voiceRelPath?: string
    voiceDurationMs?: number
    ts?: number
    clientId?: string
    translation?: string
    translationLang?: string
    tool_calls?: unknown
    tool_call_id?: string
    name?: string
  }>,
): number[] {
  const handle = openRoleDb(roleId)
  const base = Date.now()
  const ids: number[] = []
  let lastPreview = ''

  handle.port.transaction(() => {
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (!item) continue
      const ts = typeof item.ts === 'number' && Number.isFinite(item.ts) ? item.ts : base + i
      const roomId = typeof item.roomId === 'string' && item.roomId.trim() ? item.roomId.trim() : 'direct'
      const kind = typeof item.kind === 'string' && item.kind.trim() ? item.kind.trim() : 'chat'
      const speakerId = typeof item.speakerId === 'string' && item.speakerId.trim() ? item.speakerId.trim() : null
      const speakerName = typeof item.speakerName === 'string' && item.speakerName.trim() ? item.speakerName.trim() : null
      const emotion = typeof item.emotion === 'string' && item.emotion.trim() ? item.emotion.trim() : null
      const rawPerformance =
        typeof item.rawPerformance === 'string' && item.rawPerformance.trim() ? item.rawPerformance.trim() : null
      const voiceRelPath =
        typeof item.voiceRelPath === 'string' && item.voiceRelPath.trim() ? item.voiceRelPath.trim() : null
      const voiceDurationMs =
        typeof item.voiceDurationMs === 'number' && Number.isFinite(item.voiceDurationMs)
          ? Math.round(item.voiceDurationMs)
          : null
      const clientId = typeof item.clientId === 'string' && item.clientId.trim() ? item.clientId.trim() : null
      const translation = typeof item.translation === 'string' && item.translation.trim() ? item.translation.trim() : null
      const translationLang =
        typeof item.translationLang === 'string' && item.translationLang.trim()
          ? item.translationLang.trim()
          : null

      const { contentText, attachmentsJson } = serializeChatContent(item)
      const info = handle.port.run(
        `INSERT OR IGNORE INTO messages(${INSERT_COLS})
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
        [
          roomId,
          item.role,
          speakerId,
          speakerName,
          contentText,
          attachmentsJson,
          rawPerformance,
          emotion,
          voiceRelPath,
          voiceDurationMs,
          ts,
          kind,
          clientId,
          translation,
          translationLang,
        ],
      )
      if (info.changes > 0) {
        ids.push(info.lastInsertRowid)
        indexMessage(handle, info.lastInsertRowid, contentText)
      } else if (clientId) {
        const existing = handle.port.query<{ id: number }>(
          'SELECT id FROM messages WHERE client_id = ? LIMIT 1',
          [clientId],
        )[0]
        if (existing) ids.push(Number(existing.id))
      }

      if (roomId === 'direct') {
        const visible = visibleMessageText(contentText).trim()
        if (visible) lastPreview = visible.slice(0, 80)
      }
    }
  })

  if (lastPreview) {
    writeRoleSummaryCache(roleId, {
      lastActiveAt: base + items.length,
      lastMessagePreview: lastPreview,
    })
  }
  return ids
}

export function updateMessageTranslation(
  roleId: string,
  match: { dbId?: number; clientId?: string },
  translation: string,
  translationLang: string,
): boolean {
  const cleanText = translation.trim()
  const cleanLang = translationLang.trim()
  if (!cleanText) return false
  const handle = openRoleDb(roleId)
  if (typeof match.dbId === 'number') {
    const info = handle.port.run(
      'UPDATE messages SET translation = ?, translation_lang = ? WHERE id = ?',
      [cleanText, cleanLang, match.dbId],
    )
    return info.changes > 0
  }
  if (match.clientId?.trim()) {
    const info = handle.port.run(
      'UPDATE messages SET translation = ?, translation_lang = ? WHERE client_id = ?',
      [cleanText, cleanLang, match.clientId.trim()],
    )
    return info.changes > 0
  }
  return false
}

export function updateMessageVoice(
  roleId: string,
  match: { dbId?: number; clientId?: string },
  voiceRelPath: string,
  voiceDurationMs?: number,
): boolean {
  const cleanRel = voiceRelPath.trim().replace(/\\/g, '/')
  if (!cleanRel) return false
  const dur = typeof voiceDurationMs === 'number' && Number.isFinite(voiceDurationMs) ? Math.round(voiceDurationMs) : null
  const handle = openRoleDb(roleId)
  if (typeof match.dbId === 'number') {
    const info = handle.port.run(
      'UPDATE messages SET voice_rel_path = ?, voice_duration_ms = COALESCE(?, voice_duration_ms) WHERE id = ?',
      [cleanRel, dur, match.dbId],
    )
    return info.changes > 0
  }
  if (match.clientId?.trim()) {
    const info = handle.port.run(
      'UPDATE messages SET voice_rel_path = ?, voice_duration_ms = COALESCE(?, voice_duration_ms) WHERE client_id = ?',
      [cleanRel, dur, match.clientId.trim()],
    )
    return info.changes > 0
  }
  return false
}

export function getMessageById(roleId: string, messageId: number): MessageRow | null {
  const handle = openRoleDb(roleId)
  const found = handle.port.query<RawMessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ? LIMIT 1`,
    [messageId],
  )[0]
  return found ? toMessageRow(roleId, found) : null
}

export function getMessageRowById(
  roleId: string,
  id: number,
  roomId?: string,
): MessageRow | null {
  const handle = openRoleDb(roleId)
  const sql = roomId
    ? `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ? AND room_id = ? LIMIT 1`
    : `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ? LIMIT 1`
  const params = roomId ? [id, roomId] : [id]
  const found = handle.port.query<RawMessageRow>(sql, params)[0]
  return found ? toMessageRow(roleId, found) : null
}

export function archiveMessagesRange(roleId: string, fromId: number, toId: number, roomId = 'direct'): number {
  const handle = openRoleDb(roleId)
  return handle.port.transaction(
    () =>
      handle.port.run(
        'UPDATE messages SET archived = 1 WHERE room_id = ? AND archived = 0 AND id >= ? AND id <= ?',
        [roomId, fromId, toId],
      ).changes,
  )
}

export function commitCompression(
  roleId: string,
  fromId: number,
  toId: number,
  summary: { text: string; message_count: number; start_ts: number; end_ts: number; room_id?: string },
): { archived: number } {
  const handle = openRoleDb(roleId)
  const roomId = summary.room_id ?? 'direct'
  return handle.port.transaction(() => {
    const bounds = handle.port.query<{ min_ts: number | null; max_ts: number | null }>(
      'SELECT MIN(ts) AS min_ts, MAX(ts) AS max_ts FROM messages WHERE room_id = ? AND archived = 0 AND id >= ? AND id <= ?',
      [roomId, fromId, toId],
    )[0]
    const archived = handle.port.run(
      'UPDATE messages SET archived = 1 WHERE room_id = ? AND archived = 0 AND id >= ? AND id <= ?',
      [roomId, fromId, toId],
    ).changes
    if (archived === 0) return { archived }
    const startTs = typeof bounds?.min_ts === 'number' ? bounds.min_ts : summary.start_ts
    const endTs = typeof bounds?.max_ts === 'number' ? bounds.max_ts : summary.end_ts
    handle.port.run(
      'INSERT INTO summaries(room_id, from_msg_id, to_msg_id, start_ts, end_ts, text, message_count, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
      [roomId, fromId, toId, startTs, endTs, summary.text, summary.message_count, Date.now()],
    )
    return { archived }
  })
}

export function latestMessageId(roleId: string, roomId = 'direct'): number | null {
  const found = openRoleDb(roleId).port.query<{ m: number | null }>(
    'SELECT MAX(id) AS m FROM messages WHERE room_id = ? AND archived = 0',
    [roomId],
  )
  const v = found[0]?.m
  return typeof v === 'number' ? v : null
}

/** 显式清空对话：标记 archived = 2 并从 FTS 索引中移除，避免检索命中已清空的对话（与 archived = 1 的压缩归档区分） */
export function clearRoleMessages(roleId: string, roomId = 'direct'): void {
  const handle = openRoleDb(roleId)
  handle.port.transaction(() => {
    handle.port.run('UPDATE messages SET archived = 2 WHERE room_id = ? AND archived = 0', [roomId])
    handle.port.run('DELETE FROM messages_fts WHERE rowid IN (SELECT id FROM messages WHERE archived = 2)')
  })
  writeRoleSummaryCache(roleId, { lastMessagePreview: '' })
}
