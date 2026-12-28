import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const mockCfg = vi.hoisted(() => ({
  activeRoleId: 'role-a' as string | null,
  multimodal: true,
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => os.tmpdir() },
  BrowserWindow: { getAllWindows: () => [] },
  desktopCapturer: { getSources: vi.fn(async () => []) },
  screen: { getAllDisplays: () => [], getPrimaryDisplay: () => ({ id: 1 }) },
}))

vi.mock('../../src/main/services/config/store', () => ({
  readConfig: () => ({
    activeRoleId: mockCfg.activeRoleId,
    runningRoles: {},
    llm: {
      apiKey: 'k',
      baseURL: 'https://example.com',
      modelName: 'deepseek-flash',
      multimodal: mockCfg.multimodal,
    },
    memory: { injectCharCap: 8000, batchTurns: 8, idleMinutes: 5, fallbackHours: 12, briefMode: 'hybrid' },
    tools: { webSearch: { provider: 'local', tavilyKey: '' }, fileSearchDirs: [] },
    gameMode: { enabled: true, games: [] },
    screen: { excludeSelf: true, watch: false },
  }),
  writeConfig: () => undefined,
  onConfigWritten: () => () => undefined,
}))

import { SCENE_RECALL_MARKER } from '@shared/presence/screen'
import * as memoryDb from '../../src/main/services/memory/db'
import { recallVerbatim } from '../../src/main/services/memory'
import { resolveRoleAttachmentPath, writeRoleAttachment } from '../../src/main/services/infra/media'
import { executeTool, initTools } from '../../src/main/services/tools'
import { writeSpoolFrame } from '../../src/main/services/witness/spool'
import {
  clearWitnessFramesForRole,
  getWitnessFramesUsageForRole,
  persistJudgeResult,
} from '../../src/main/services/witness/persist'

describe('陪伴见证写入、画面清理引用安全与 recall_scene 回退', () => {
  let tmpRoot = ''
  let spoolRoot = ''
  const prevDataDir = process.env.OPENGAL_DATA_DIR

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'og-witness-pr-'))
    spoolRoot = path.join(tmpRoot, 'spool')
    process.env.OPENGAL_DATA_DIR = tmpRoot
    await memoryDb.initMemoryDb(tmpRoot)
    await memoryDb.memoryDbReady()
    initTools()
  })

  afterAll(() => {
    memoryDb.closeMemoryDb()
    if (prevDataDir === undefined) delete process.env.OPENGAL_DATA_DIR
    else process.env.OPENGAL_DATA_DIR = prevDataDir
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('同时写入多个运行中角色，clearFrames 仅删除 witness 独占图片且保留共享图片与数据库行', async () => {
    const sharedBytes = Buffer.from('same-hash-shared-image')
    const witnessOnlyBytes = Buffer.from('witness-only-image-bytes')

    const f1 = writeSpoolFrame(
      { ts: 1_760_000_001_000, jpegBytes: sharedBytes, app: 'Game', title: 'Detroit', displayIds: ['1'] },
      spoolRoot,
    )
    const f2 = writeSpoolFrame(
      { ts: 1_760_000_006_000, jpegBytes: witnessOnlyBytes, app: 'Game', title: 'Detroit', displayIds: ['1'] },
      spoolRoot,
    )

    // 先在 role-a 的普通聊天分区写入一份同哈希图片
    const sharedUrl = writeRoleAttachment('role-a', sharedBytes, 'jpg')
    memoryDb.saveChatMessages('role-a', [
      {
        role: 'user',
        roomId: 'direct',
        ts: 1_760_000_000_000,
        content: [
          { type: 'text', text: '我发了一张图' },
          { type: 'image_url', image_url: { url: sharedUrl } },
        ],
      },
    ])

    const count = persistJudgeResult(
      ['role-a', 'role-b'],
      [f1, f2],
      {
        present: true,
        activity: '玩《底特律：变人》',
        events: [
          { frames: [1, 2], kind: 'choice', importance: 8, text: '康纳在屋顶选择说服人质' },
        ],
        keep: [1, 2],
        summary: '底特律屋顶章节',
      },
    )
    expect(count).toBe(2)

    // recallVerbatim 标注角色标签「你看到的」与「用户」
    const verbatim = await recallVerbatim('role-a', '说服人质', 1500)
    expect(verbatim).toContain('你看到的:')
    expect(verbatim).toContain('说服人质')
    const userVerbatim = await recallVerbatim('role-a', '发了一张图', 1500)
    expect(userVerbatim).toContain('用户:')

    // recall_scene 在多模态开启时返回带 SCENE_RECALL_MARKER 的图片
    mockCfg.multimodal = true
    const sceneOk = await executeTool(
      'recall_scene',
      JSON.stringify({ query: '说服人质' }),
      { roleId: 'role-a' },
    )
    expect(sceneOk.ok).toBe(true)
    if (sceneOk.ok) {
      expect(sceneOk.result).toContain('说服人质')
      expect(sceneOk.result).toContain(SCENE_RECALL_MARKER)
      expect(sceneOk.result).toContain('data:image/jpeg;base64,')
    }

    // 主模型不支持识图时只返回文字，不带图片标记
    mockCfg.multimodal = false
    const sceneTextOnly = await executeTool(
      'recall_scene',
      JSON.stringify({ query: '说服人质' }),
      { roleId: 'role-a' },
    )
    expect(sceneTextOnly.ok).toBe(true)
    if (sceneTextOnly.ok) {
      expect(sceneTextOnly.result).toContain('说服人质')
      expect(sceneTextOnly.result).not.toContain(SCENE_RECALL_MARKER)
    }

    // role-a 清理见证画面：只删 witness-only 图，不删被 direct 共用的 shared 图，也不删数据库行
    const usageBefore = getWitnessFramesUsageForRole('role-a')
    expect(usageBefore.fileCount).toBe(1)

    const cleared = clearWitnessFramesForRole('role-a')
    expect(cleared.deletedFiles).toBe(1)

    const sharedAbs = resolveRoleAttachmentPath('role-a', sharedUrl)!
    expect(fs.existsSync(sharedAbs)).toBe(true)

    // role-b 两个文件都是 witness 独占，全清后 recall_scene 容忍缺失文件并回退纯文字
    const clearedB = clearWitnessFramesForRole('role-b')
    expect(clearedB.deletedFiles).toBe(2)

    mockCfg.multimodal = true
    const sceneMissingFile = await executeTool(
      'recall_scene',
      JSON.stringify({ query: '说服人质' }),
      { roleId: 'role-b' },
    )
    expect(sceneMissingFile.ok).toBe(true)
    if (sceneMissingFile.ok) {
      expect(sceneMissingFile.result).toContain('说服人质')
      expect(sceneMissingFile.result).not.toContain(SCENE_RECALL_MARKER)
    }

    const notFound = await executeTool(
      'recall_scene',
      JSON.stringify({ query: '完全不存在的关键词XYZ' }),
      { roleId: 'role-b' },
    )
    expect(notFound.ok).toBe(true)
    if (notFound.ok) expect(notFound.result).toBe('没有找到当时的画面')
  })
})
