import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as db from '../../src/main/services/memory/db'
import { setReadyPromise } from '../../src/main/services/memory/db/core'
import { writeRoleVoiceFile } from '../../src/main/services/infra/media'
import { listZipEntries, readZipEntryBuffer } from '../../src/main/services/infra/zipArchive'
import { exportOwnedRoleBackupZip, exportPureRoleCardZip } from '../../src/main/services/role/lifecycle'
import { materializeRole } from '../../src/main/services/role/store'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'og-role-storage-v1-'))
const dataRoot = path.join(tmpRoot, 'data')
const modTemplateDir = path.join(tmpRoot, 'mods', 'kaltsit-template')

describe('单角色结构化存储、硬链接实例化与纯净角色卡防泄密导出', () => {
  beforeAll(async () => {
    fs.mkdirSync(path.join(modTemplateDir, 'sprites'), { recursive: true })
    fs.mkdirSync(path.join(modTemplateDir, 'voice'), { recursive: true })
    fs.writeFileSync(
      path.join(modTemplateDir, 'opengal.json'),
      JSON.stringify(
        {
          schemaVersion: 1,
          id: 'kaltsit',
          name: '凯尔希',
          displayName: '凯尔希',
          windowMode: 'mate',
          performance: {
            mode: 'sprite',
            sprite: { spriteDir: 'sprites', defaultSprite: 'idle.png' },
          },
          persona: {
            description: '罗德岛医疗负责人',
            personality: '冷静克制',
          },
        },
        null,
        2,
      ),
      'utf-8',
    )
    fs.writeFileSync(path.join(modTemplateDir, 'sprites', 'idle.png'), Buffer.from([137, 80, 78, 71, 1, 2, 3, 4]))
    fs.writeFileSync(path.join(modTemplateDir, 'voice', 'model.onnx'), Buffer.from('onnx-weights-placeholder'))
    await db.initMemoryDb(dataRoot)
    await db.memoryDbReady()
  })

  afterAll(() => {
    db.closeMemoryDb()
    setReadyPromise(null)
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('从 mods 实例化到 data/roles 时对静态大文件同盘硬链接，且保存结构化消息与语音引用', () => {
    const roleDir = materializeRole(
      dataRoot,
      modTemplateDir,
      '凯尔希',
      { id: 'kaltsit', folder: 'kaltsit-template', version: '1.0.0' },
      { roleId: 'kaltsit', mode: 'life' },
    )

    const srcModelFile = path.join(modTemplateDir, 'voice', 'model.onnx')
    const dstModelFile = path.join(roleDir, 'voice', 'model.onnx')
    expect(fs.readFileSync(dstModelFile).toString('utf-8')).toBe('onnx-weights-placeholder')
    fs.rmSync(srcModelFile, { force: true })
    expect(fs.existsSync(dstModelFile)).toBe(true)
    expect(fs.readFileSync(dstModelFile).toString('utf-8')).toBe('onnx-weights-placeholder')

    const ids = db.saveChatMessages('kaltsit', [
      { role: 'user', content: '博士今天有点发烧', ts: 10_000, clientId: 'u-1' },
      {
        role: 'assistant',
        content: '先测体温，不要硬撑。',
        emotion: 'worried',
        rawPerformance: '<e:worried>先测体温，不要硬撑。',
        ts: 10_500,
        clientId: 'a-1',
      },
    ])
    expect(ids).toHaveLength(2)

    const voiceRel = writeRoleVoiceFile('kaltsit', Buffer.from('OggS-fake-opus-stream'), 'ogg', new Date(2026, 11, 15))
    expect(voiceRel.startsWith('voices/2026-12/')).toBe(true)
    expect(db.updateMessageVoice('kaltsit', { dbId: ids[1] }, voiceRel, 2400)).toBe(true)

    const rows = db.listUnarchivedMessages('kaltsit')
    expect(rows).toHaveLength(2)
    expect(rows[1]?.content).toBe('先测体温，不要硬撑。')
    expect(rows[1]?.emotion).toBe('worried')
    expect(rows[1]?.raw_performance).toBe('<e:worried>先测体温，不要硬撑。')
    expect(rows[1]?.voice_rel_path).toBe(voiceRel)
    expect(rows[1]?.voice_duration_ms).toBe(2400)

    const hydrated = db.messageRowToChatMessage('kaltsit', rows[1]!)
    expect(hydrated.emotion).toBe('worried')
    expect(hydrated.voiceDurationMs).toBe(2400)
    expect(hydrated.voiceUrl?.startsWith('opengal://roles/')).toBe(true)
  })

  it('导出纯净角色卡 (.zip) 物理剔除私人数据库与语音，而完整备份 (.zip) 保留全部生命数据', () => {
    const pureZip = path.join(tmpRoot, 'exports', 'kaltsit-pure.zip')
    const backupZip = path.join(tmpRoot, 'exports', 'kaltsit-backup.zip')

    exportPureRoleCardZip(dataRoot, 'kaltsit', pureZip)
    const pureBuf = fs.readFileSync(pureZip)
    const pureNames = listZipEntries(pureBuf).map((e) => e.name)
    expect(pureNames).toContain('opengal.json')
    expect(pureNames).toContain('sprites/idle.png')
    expect(pureNames).toContain('voice/model.onnx')
    expect(pureNames.some((n) => n.includes('memory.db'))).toBe(false)
    expect(pureNames.some((n) => n.startsWith('voices/'))).toBe(false)
    expect(pureNames.some((n) => n.startsWith('attachments/'))).toBe(false)
    expect(pureNames).not.toContain('meta.json')

    exportOwnedRoleBackupZip(dataRoot, 'kaltsit', backupZip)
    const backupBuf = fs.readFileSync(backupZip)
    const backupNames = listZipEntries(backupBuf).map((e) => e.name)
    expect(backupNames).toContain('opengal.json')
    expect(backupNames).toContain('memory.db')
    expect(backupNames.some((n) => n.startsWith('voices/2026-12/'))).toBe(true)
    const metaJson = JSON.parse(readZipEntryBuffer(backupBuf, 'meta.json')!.toString('utf-8')) as {
      archiveType?: string
    }
    expect(metaJson.archiveType).toBe('role-instance-backup')
  })

  it('角色目录混入 .ckpt / .pth 等危险反序列化权重时拒绝导出纯净角色卡', () => {
    const roguePath = path.join(dataRoot, 'roles', '凯尔希', 'voice', 'malicious.ckpt')
    fs.writeFileSync(roguePath, 'pickle-payload')
    try {
      expect(() =>
        exportPureRoleCardZip(dataRoot, 'kaltsit', path.join(tmpRoot, 'exports', 'blocked.zip')),
      ).toThrow(/不安全的权重/)
    } finally {
      fs.rmSync(roguePath, { force: true })
    }
  })
})
