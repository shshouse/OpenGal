import fs from 'node:fs'
import { formatWitnessTimestamp } from '@shared/witness/session'
import type { WitnessJudgeResult, WitnessRoleFramesUsage } from '@shared/witness/types'
import type { MessageContentPart } from '@shared/types'
import {
  resolveRoleAttachmentPath,
  SELF_ATTACHMENT_PREFIX,
  writeRoleAttachment,
} from '../infra/media'
import { openRoleDb, saveChatMessages } from '../memory/db'
import { listOwnedRoleCards } from '../role/cardLoader'
import type { SpoolFrame } from './spool'

const MAX_IMAGES_PER_EVENT = 2
const SELF_ATTACHMENT_RE = /opengal:\/\/self-attachments\/([^"'\s\\\]]+)/g

function collectReferencedAttachmentUrls(raw: string | null | undefined, out: Set<string>): void {
  if (!raw || !raw.includes(SELF_ATTACHMENT_PREFIX)) return
  for (const match of raw.matchAll(SELF_ATTACHMENT_RE)) {
    if (match[1]) out.add(`${SELF_ATTACHMENT_PREFIX}${match[1]}`)
  }
}

export function collectWitnessExclusiveAttachmentUrls(roleId: string): Set<string> {
  const handle = openRoleDb(roleId)
  const witnessUrls = new Set<string>()
  const otherUrls = new Set<string>()

  const witnessRows = handle.port.query<{ content: string; attachments_json: string | null }>(
    "SELECT content, attachments_json FROM messages WHERE room_id = 'witness'",
  )
  for (const row of witnessRows) {
    collectReferencedAttachmentUrls(row.content, witnessUrls)
    collectReferencedAttachmentUrls(row.attachments_json, witnessUrls)
  }

  const otherRows = handle.port.query<{ content: string; attachments_json: string | null }>(
    "SELECT content, attachments_json FROM messages WHERE room_id != 'witness'",
  )
  for (const row of otherRows) {
    collectReferencedAttachmentUrls(row.content, otherUrls)
    collectReferencedAttachmentUrls(row.attachments_json, otherUrls)
  }

  for (const url of otherUrls) {
    witnessUrls.delete(url)
  }
  return witnessUrls
}

export function persistJudgeResult(
  roleIds: readonly string[],
  frames: readonly SpoolFrame[],
  result: WitnessJudgeResult,
): number {
  if (roleIds.length === 0 || result.events.length === 0) return 0

  const keepSet = new Set(result.keep)
  const frameBytes = new Map<number, Buffer>()
  for (const frameNum of keepSet) {
    const frame = frames[frameNum - 1]
    if (!frame) continue
    try {
      frameBytes.set(frameNum, fs.readFileSync(frame.imagePath))
    } catch {
      // 单帧读取失败时跳过附带图片，保留文字记录
    }
  }

  const fallbackTs = frames[0]?.ts ?? Date.now()
  let written = 0

  for (const roleId of roleIds) {
    const items: Array<{
      role: string
      roomId: string
      kind: string
      ts: number
      content: string | MessageContentPart[]
    }> = []

    for (const event of result.events) {
      const firstFrameNum = event.frames[0]
      const ts = (firstFrameNum ? frames[firstFrameNum - 1]?.ts : undefined) ?? fallbackTs
      const label = result.activity ? ` ${result.activity}` : ''
      const line = `[${formatWitnessTimestamp(ts)}${label}] ${event.text}`

      const keptForEvent = event.frames
        .filter((n) => keepSet.has(n) && frameBytes.has(n))
        .slice(0, MAX_IMAGES_PER_EVENT)

      const imageParts: MessageContentPart[] = []
      for (const n of keptForEvent) {
        const bytes = frameBytes.get(n)
        if (!bytes) continue
        const url = writeRoleAttachment(roleId, bytes, 'jpg')
        imageParts.push({ type: 'image_url', image_url: { url } })
      }

      items.push({
        role: 'observation',
        roomId: 'witness',
        kind: 'observation',
        ts,
        content: imageParts.length > 0 ? [{ type: 'text', text: line }, ...imageParts] : line,
      })
    }

    if (items.length > 0) {
      saveChatMessages(roleId, items)
      written += items.length
    }
  }
  return written
}

export function getWitnessFramesUsageForRole(roleId: string): { fileCount: number; bytes: number } {
  const urls = collectWitnessExclusiveAttachmentUrls(roleId)
  let fileCount = 0
  let bytes = 0
  for (const url of urls) {
    const abs = resolveRoleAttachmentPath(roleId, url)
    if (!abs) continue
    try {
      const stat = fs.statSync(abs)
      if (stat.isFile()) {
        fileCount += 1
        bytes += stat.size
      }
    } catch {
      // 文件已清除时跳过
    }
  }
  return { fileCount, bytes }
}

export function listAllWitnessFramesUsage(): WitnessRoleFramesUsage[] {
  const cards = listOwnedRoleCards()
  return cards.map((card) => {
    const stats = getWitnessFramesUsageForRole(card.id)
    return {
      roleId: card.id,
      roleName: card.displayName ?? card.name,
      fileCount: stats.fileCount,
      bytes: stats.bytes,
    }
  })
}

export function clearWitnessFramesForRole(roleId: string): {
  deletedFiles: number
  freedBytes: number
} {
  // 仅删除仅被 witness 分区引用的图片文件，不删任何数据库行，且绝不删聊天消息引用的同哈希文件
  const urls = collectWitnessExclusiveAttachmentUrls(roleId)
  let deletedFiles = 0
  let freedBytes = 0
  for (const url of urls) {
    const abs = resolveRoleAttachmentPath(roleId, url)
    if (!abs) continue
    try {
      const stat = fs.statSync(abs)
      if (!stat.isFile()) continue
      fs.unlinkSync(abs)
      deletedFiles += 1
      freedBytes += stat.size
    } catch {
      // 已不存在或并发删除
    }
  }
  return { deletedFiles, freedBytes }
}
