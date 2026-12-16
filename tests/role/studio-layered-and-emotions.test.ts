import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, describe, expect, it } from 'vitest'
import {
  closeMemoryDb,
  initMemoryDb,
  listUnarchivedMessages,
  memoryDbReady,
  saveChatMessages,
} from '../../src/main/services/memory/db'
import { setReadyPromise } from '../../src/main/services/memory/db/core'
import { getOwnedRoleCard } from '../../src/main/services/role/cardLoader'
import {
  importOwnedRoleAssetFromFile,
  listOwnedRoleAssets,
  saveRoleCard,
} from '../../src/main/services/role/cardWriter'
import { createBlankRoleDir } from '../../src/main/services/role/store'
import { LayeredSpriteCalibrator } from '../../src/renderer/src/features/role/LayeredSpriteCalibrator'
import { RoleVoiceEmotionsPanel } from '../../src/renderer/src/features/role/RoleVoiceEmotionsPanel'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'og-m5-studio-'))
const prevDataEnv = process.env.OPENGAL_DATA_DIR

afterAll(() => {
  closeMemoryDb()
  setReadyPromise(null)
  if (prevDataEnv === undefined) delete process.env.OPENGAL_DATA_DIR
  else process.env.OPENGAL_DATA_DIR = prevDataEnv
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

describe('里程碑 5：旧表无缝备份补列、工坊差分立绘与多情绪音色编辑闭环', () => {
  it('遇到缺 room_id 的旧 9 列 memory.db 时先自动备份再补列建索引，读写零报错', async () => {
    const dataRoot = path.join(tmpRoot, 'legacy-col-data')
    const backupRoot = path.join(tmpRoot, 'legacy-col-backups')
    const roleDir = path.join(dataRoot, 'roles', 'legacy-kaltsit')
    fs.mkdirSync(roleDir, { recursive: true })
    fs.writeFileSync(
      path.join(roleDir, 'opengal.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'legacy-kaltsit',
        name: '凯尔希',
        persona: { description: '医生', personality: '冷静' },
      }),
    )

    const dbPath = path.join(roleDir, 'memory.db')
    const legacyDb = new DatabaseSync(dbPath)
    legacyDb.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta(key, value) VALUES ('schema_version', '1');
      CREATE TABLE messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        ts INTEGER NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0,
        kind TEXT NOT NULL DEFAULT 'chat',
        client_id TEXT,
        translation TEXT,
        translation_lang TEXT
      );
      INSERT INTO messages(role, content, ts, archived) VALUES ('user', '旧表里的历史问候', 1000, 0);
    `)
    legacyDb.close()

    process.env.OPENGAL_DATA_DIR = dataRoot
    closeMemoryDb()
    setReadyPromise(null)
    await initMemoryDb(dataRoot, backupRoot)
    await memoryDbReady()

    saveChatMessages('legacy-kaltsit', [
      {
        role: 'assistant',
        content: '新表结构下的回复',
        emotion: 'happy',
        voiceRelPath: 'voices/2026-12/sample.ogg',
        voiceDurationMs: 1800,
        clientId: 'new-msg-1',
        ts: 2000,
      },
    ])

    const rows = listUnarchivedMessages('legacy-kaltsit')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.content).toBe('旧表里的历史问候')
    expect(rows[1]?.room_id).toBe('direct')
    expect(rows[1]?.emotion).toBe('happy')
    expect(rows[1]?.voice_rel_path).toBe('voices/2026-12/sample.ogg')

    const roleBackupDir = path.join(backupRoot, 'roles', 'legacy-kaltsit')
    expect(fs.existsSync(roleBackupDir)).toBe(true)
    expect(fs.readdirSync(roleBackupDir).some((f) => f.startsWith('memory-pre-v1-'))).toBe(true)
  })

  it('支持角色目录内图片/音频素材导入、拦截危险权重，并持久化差分立绘坐标与多情绪样本', () => {
    const dataRoot = path.join(tmpRoot, 'studio-save-data')
    process.env.OPENGAL_DATA_DIR = dataRoot
    const created = createBlankRoleDir(dataRoot, {
      name: 'senren',
      displayName: '朝武芳乃',
      language: 'ja',
      persona: { description: '巫女', personality: '认真略害羞' },
    })

    const extSrcDir = path.join(tmpRoot, 'external-assets')
    fs.mkdirSync(extSrcDir, { recursive: true })
    const basePng = path.join(extSrcDir, 'body_base.png')
    const happyPng = path.join(extSrcDir, 'face_happy.png')
    const happyWav = path.join(extSrcDir, 'happy_ref.wav')
    const sadWav = path.join(extSrcDir, 'sad_ref.wav')
    const unsafeCkpt = path.join(extSrcDir, 'evil.ckpt')
    fs.writeFileSync(basePng, 'fake-png-base')
    fs.writeFileSync(happyPng, 'fake-png-happy')
    fs.writeFileSync(happyWav, 'fake-wav-happy')
    fs.writeFileSync(sadWav, 'fake-wav-sad')
    fs.writeFileSync(unsafeCkpt, 'pickle-payload')

    expect(() =>
      importOwnedRoleAssetFromFile(created.roleId, unsafeCkpt, 'audio', 'voice/emotions', dataRoot),
    ).toThrow(/仅支持导入/)

    const importedBase = importOwnedRoleAssetFromFile(
      created.roleId,
      basePng,
      'image',
      'sprites',
      dataRoot,
    )
    const importedHappyImg = importOwnedRoleAssetFromFile(
      created.roleId,
      happyPng,
      'image',
      'sprites/patches',
      dataRoot,
    )
    const importedHappyWav = importOwnedRoleAssetFromFile(
      created.roleId,
      happyWav,
      'audio',
      'voice/emotions',
      dataRoot,
    )
    const importedSadWav = importOwnedRoleAssetFromFile(
      created.roleId,
      sadWav,
      'audio',
      'voice/emotions',
      dataRoot,
    )

    expect(listOwnedRoleAssets(created.roleId, 'image', dataRoot).map((a) => a.relPath)).toEqual([
      'sprites/body_base.png',
      'sprites/patches/face_happy.png',
    ])
    expect(listOwnedRoleAssets(created.roleId, 'audio', dataRoot).map((a) => a.relPath)).toEqual([
      'voice/emotions/happy_ref.wav',
      'voice/emotions/sad_ref.wav',
    ])

    const saved = saveRoleCard(
      created.roleId,
      {
        persona: { description: '巫女', personality: '认真略害羞' },
        performanceMode: 'layered-sprite',
        layeredSprite: {
          base: importedBase.relPath,
          width: 1280,
          height: 1280,
          expressions: {
            happy: {
              patch: importedHappyImg.relPath,
              x: 547,
              y: 58,
              width: 144,
              height: 189,
            },
          },
        },
        voice: {
          engine: 'genie',
          referenceAudio: importedHappyWav.relPath,
          referenceText: 'おはようございます。',
          referenceLanguage: 'ja',
          outputLanguage: 'ja',
          emotions: {
            happy: {
              referenceAudio: importedHappyWav.relPath,
              referenceText: '今日はいい天気ですね！',
            },
            sad: {
              referenceAudio: importedSadWav.relPath,
              referenceText: '少し寂しいです……',
            },
          },
        },
      },
      dataRoot,
    )

    expect(saved.warnings).toEqual([])
    const reloaded = getOwnedRoleCard(created.roleId, dataRoot)
    expect(reloaded).not.toBeNull()
    expect(reloaded?.performance.mode).toBe('layered-sprite')
    expect(reloaded?.layeredSpriteFrames?.expressions.happy).toMatchObject({
      x: 547,
      y: 58,
      width: 144,
      height: 189,
    })
    expect(reloaded?.staticCapabilities?.voiceEmotions.sort()).toEqual(['happy', 'sad'])
    expect(reloaded?.staticCapabilities?.expressions).toContain('happy')

    const calibratorHtml = renderToStaticMarkup(
      React.createElement(LayeredSpriteCalibrator, { role: reloaded!, onSaved: () => {} }),
    )
    expect(calibratorHtml).toContain('差分叠层立绘校准')
    expect(calibratorHtml).toContain('保存并启用差分立绘')

    const voiceHtml = renderToStaticMarkup(
      React.createElement(RoleVoiceEmotionsPanel, { role: reloaded!, onSaved: () => {} }),
    )
    expect(voiceHtml).toContain('角色音色与多情绪样本')
    expect(voiceHtml).toContain('happy')
    expect(voiceHtml).toContain('sad')
  })
})
