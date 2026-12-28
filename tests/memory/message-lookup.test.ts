import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as memoryDb from '../../src/main/services/memory/db'

describe('单行消息按 ID 精确读取', () => {
  let tmpRoot = ''

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'og-msg-lookup-'))
    await memoryDb.initMemoryDb(tmpRoot)
    await memoryDb.memoryDbReady()
  })

  afterAll(() => {
    memoryDb.closeMemoryDb()
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('按 ID 与分区读取单条消息，不匹配或不存在返回 null', () => {
    const roleId = 'role-lookup'
    const [directId, witnessId] = memoryDb.saveChatMessages(roleId, [
      { role: 'user', content: '你好', roomId: 'direct', ts: 1000 },
      { role: 'observation', content: '看到在玩游戏', roomId: 'witness', ts: 2000 },
    ])

    expect(typeof directId).toBe('number')
    expect(typeof witnessId).toBe('number')

    const row = memoryDb.getMessageRowById(roleId, directId!)
    expect(row?.id).toBe(directId)
    expect(row?.content).toBe('你好')
    expect(row?.room_id).toBe('direct')

    expect(memoryDb.getMessageRowById(roleId, directId!, 'direct')?.id).toBe(directId)
    expect(memoryDb.getMessageRowById(roleId, directId!, 'witness')).toBeNull()
    expect(memoryDb.getMessageRowById(roleId, witnessId!, 'witness')?.content).toBe('看到在玩游戏')
    expect(memoryDb.getMessageRowById(roleId, 999999)).toBeNull()
  })
})
