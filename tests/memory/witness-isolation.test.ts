import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as memoryDb from '../../src/main/services/memory/db'
import { applyCandidates, pendingFromArchive } from '../../src/main/services/memory'

describe('witness 分区与聊天主线隔离', () => {
  let tmpRoot = ''

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'og-witness-iso-'))
    await memoryDb.initMemoryDb(tmpRoot)
    await memoryDb.memoryDbReady()
  })

  afterAll(() => {
    memoryDb.closeMemoryDb()
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('witness 记录不进入聊天历史、游标与提取，但可被全文检索并支持按分区筛选', async () => {
    const roleId = 'role-iso'
    const [chatId1, witnessId, chatId2] = memoryDb.saveChatMessages(roleId, [
      { role: 'user', content: '晚上准备玩底特律', roomId: 'direct', ts: 1000 },
      {
        role: 'observation',
        roomId: 'witness',
        kind: 'observation',
        ts: 2000,
        content: [
          { type: 'text', text: '[12-28 14:30 底特律：变人] 康纳选择说服而非开枪' },
          { type: 'image_url', image_url: { url: 'opengal://self-attachments/abc.jpg' } },
        ],
      },
      { role: 'assistant', content: '祝你玩得开心', roomId: 'direct', ts: 3000 },
    ])

    expect(memoryDb.listUnarchivedMessages(roleId).map((r) => r.id)).toEqual([chatId1, chatId2])
    expect(memoryDb.listMessagesAfter(roleId, 0, 50).map((r) => r.id)).toEqual([chatId1, chatId2])
    const pending = await pendingFromArchive(roleId, 50)
    expect(pending.entries.map((e) => e.text)).toEqual(['晚上准备玩底特律', '祝你玩得开心'])

    const witnessRow = memoryDb.getMessageRowById(roleId, witnessId!, 'witness')
    expect(witnessRow?.kind).toBe('observation')

    const allHits = memoryDb.searchMessages(roleId, '说服', { radius: 0 })
    expect(allHits.map((r) => r.id)).toEqual([witnessId])

    const directOnly = memoryDb.searchMessages(roleId, '说服', { roomId: 'direct', radius: 0 })
    expect(directOnly).toHaveLength(0)

    const witnessOnly = memoryDb.searchMessages(roleId, '底特律', { roomId: 'witness', radius: 0 })
    expect(witnessOnly.map((r) => r.id)).toEqual([witnessId])

    const compressed = memoryDb.commitCompression(roleId, chatId1!, chatId2!, {
      start_ts: 1000,
      end_ts: 3000,
      text: '聊到要玩底特律',
      message_count: 2,
    })
    expect(compressed.archived).toBe(2)
    expect(memoryDb.getMessageRowById(roleId, witnessId!, 'witness')?.archived).toBe(0)

    await applyCandidates(roleId, {
      facts: [
        {
          text: '玩过底特律：变人',
          entity: 'user',
          subject: '用户',
          attribute: '玩过的游戏',
          object: '底特律：变人',
          polarity: true,
          attributed_to: 'inferred',
          importance: 7,
          confidence: 0.8,
          reason: '见证记录',
        },
      ],
      stories: [],
      evidence: { fromTs: 1000, toTs: 3000, roomId: 'witness' },
    })
    const facts = memoryDb.listFacts(roleId)
    expect(facts).toHaveLength(1)
    const ev = memoryDb.memoryEvidence(roleId, facts[0]!.id, 5)
    expect(ev.map((r) => r.id)).toEqual([witnessId])
  })
})
