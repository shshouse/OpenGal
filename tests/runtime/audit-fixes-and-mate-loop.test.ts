import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const mockConfigState = vi.hoisted(() => ({
  activeRoleId: 'role-global' as string | null,
}))

vi.mock('electron', () => ({
  BrowserWindow: {
    getAllWindows: () => [],
  },
  app: {
    isPackaged: false,
    getPath: () => os.tmpdir(),
  },
}))

vi.mock('../../src/main/services/config/store', () => ({
  readConfig: () => ({
    activeRoleId: mockConfigState.activeRoleId,
    runningRoles: {},
    llm: { apiKey: '', baseURL: '', modelName: '', contextWindow: 1048576 },
  }),
  writeConfig: () => undefined,
}))

import { MainHeader } from '../../src/renderer/src/shell/MainHeader'
import { WindowControls } from '../../src/renderer/src/shell/WindowControls'
import { cardinalityOf, resolveCurrent } from '../../src/main/services/memory/model/model'
import * as memoryDb from '../../src/main/services/memory/db'
import { applyCandidates, buildMemoryBlock, loadFacts } from '../../src/main/services/memory'
import { buildDynamicContextBlock } from '../../src/shared/role/prompt'
import {
  parseExtractedStateShift,
  relationshipStageFromBond,
} from '../../src/shared/memory/extractionPrompt'
import {
  DEFAULT_CONTEXT_BUDGET,
  normalizeAssistantPerformance,
} from '../../src/main/services/runtime/roleSession'
import { notifyUserActivityOnRole } from '../../src/main/services/runtime/roleRuntimePool'
import { executeTool, getToolDefinitions, initTools } from '../../src/main/services/tools'

describe('架构审计闭环与 Mate 核心机制回归测试', () => {
  let tmpRoot = ''
  const prevDataDir = process.env.OPENGAL_DATA_DIR

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'og-audit-mate-'))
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

  it('无边框窗口控制区不被标题栏拖拽区覆盖，且 App 根层将 WindowControls 置于末尾', () => {
    const headerHtml = renderToStaticMarkup(
      React.createElement(
        MainHeader,
        {
          reserveWindowControls: true,
          actions: React.createElement('button', { type: 'button' }, '浏览角色市场'),
        },
        React.createElement('h1', null, '添加角色'),
      ),
    )
    expect(headerHtml.startsWith('<header class=')).toBe(true)
    expect(headerHtml.startsWith('<header style="-webkit-app-region:drag"')).toBe(false)
    expect(headerHtml).toContain('pr-36')

    const controlsHtml = renderToStaticMarkup(React.createElement(WindowControls))
    expect(controlsHtml).toContain('aria-label="最小化"')
    expect(controlsHtml).toContain('aria-label="最大化"')
    expect(controlsHtml).toContain('aria-label="关闭"')
    expect(controlsHtml).toContain('no-drag')

    const appSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/App.tsx'),
      'utf-8',
    )
    const mainCloseIdx = appSource.lastIndexOf('</main>')
    const controlsIdx = appSource.lastIndexOf('<WindowControls')
    expect(mainCloseIdx).toBeGreaterThan(0)
    expect(controlsIdx).toBeGreaterThan(mainCloseIdx)
  })

  it('前端 chatStore 已彻底移除旧的 append/replaceAll 双写订阅器', () => {
    const chatStoreSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/src/features/chat/chatStore.ts'),
      'utf-8',
    )
    expect(chatStoreSource).not.toContain('chatHistory.append')
    expect(chatStoreSource).not.toContain('chatHistory.replaceAll')
    expect(chatStoreSource).not.toContain('useChatStore.subscribe')
  })

  it('近期身体状况与近期日程作为单值槽位仲裁，状态好转后自动覆写旧矛盾记录', async () => {
    expect(cardinalityOf('近期身体状况')).toBe('single')
    expect(cardinalityOf('近期日程')).toBe('single')

    const roleId = 'role-health-slot'

    await applyCandidates(roleId, {
      facts: [
        {
          text: '用户发烧 39 度正在卧床休息',
          entity: 'user',
          subject: '用户',
          attribute: '近期身体状况',
          object: '发烧39度',
          polarity: true,
          attributed_to: 'user',
          importance: 8,
          confidence: 0.95,
          reason: '生病近况',
          valid_until: '2027-01-01',
        },
      ],
      stories: [],
    })

    await applyCandidates(roleId, {
      facts: [
        {
          text: '用户已经退烧痊愈恢复精神',
          entity: 'user',
          subject: '用户',
          attribute: '近期身体状况',
          object: '已经退烧痊愈',
          polarity: true,
          attributed_to: 'user',
          importance: 8,
          confidence: 0.95,
          reason: '身体康复更新',
          valid_until: '2027-01-01',
        },
      ],
      stories: [],
    })

    const facts = await loadFacts(roleId)
    const slots = resolveCurrent(facts).filter((s) => s.attribute === '近期身体状况')
    expect(slots).toHaveLength(1)
    expect(slots[0]?.cardinality).toBe('single')
    expect(slots[0]?.current).toHaveLength(1)
    expect(slots[0]?.current[0]?.object).toBe('已经退烧痊愈')
    expect(slots[0]?.history).toHaveLength(1)
    expect(slots[0]?.history[0]?.object).toBe('发烧39度')

    const injected = buildMemoryBlock(facts, [], 900, '身体状况怎么样') ?? ''
    expect(injected).toContain('退烧痊愈')
    expect(injected).not.toContain('发烧 39 度')
  })

  it('Life -> Chat 动态尾部注入近期日记轨迹，且入库前自动规范化漏打标签的 rawPerformance', () => {
    const block = buildDynamicContextBlock({
      selfState: {
        mood: '专注',
        energy: 82,
        relationshipStage: '熟悉',
        currentActivity: '值班中',
        shortTermGoal: '整理医疗档案',
        nextTickAt: null,
        updatedAt: 1000,
      },
      recentLifeLogs: [
        {
          id: 1,
          kind: 'diary',
          title: '夜班随笔',
          content: '今晚给阿米娅检查完指标，顺便泡了杯红茶。',
          mood: '专注',
          ts: 1000,
        },
        {
          id: 2,
          kind: 'thought',
          title: '',
          content: '不知道博士睡醒没有。',
          mood: '专注',
          ts: 1001,
        },
      ],
    })
    expect(block).toContain('【你近期的日记与生活片段】')
    expect(block).toContain('《夜班随笔》')
    expect(block).toContain('不知道博士睡醒没有')

    expect(normalizeAssistantPerformance('今天早点休息。', '今天早点休息。', 'calm')).toBe(
      '<e:calm>今天早点休息。',
    )
    expect(normalizeAssistantPerformance('<e:happy>太好了！', '太好了！', 'happy')).toBe(
      '<e:happy>太好了！',
    )

    expect(DEFAULT_CONTEXT_BUDGET).toBe(1_048_576)
  })

  it('工具执行按会话上下文 roleId 隔离记忆检索，且无消费方的 workshop_* 工具已清理', async () => {
    const allTools = getToolDefinitions('all').map((t) => t.function.name)
    expect(allTools.some((name) => name.startsWith('workshop_'))).toBe(false)

    memoryDb.appendMessage({
      role_id: 'role-global',
      role: 'user',
      content: '全局激活角色的秘密暗号是蓝鲸',
      ts: 10_000,
      archived: 1,
    })
    memoryDb.appendMessage({
      role_id: 'role-session-b',
      role: 'user',
      content: '当前会话角色的秘密暗号是白鸽',
      ts: 20_000,
      archived: 1,
    })

    mockConfigState.activeRoleId = 'role-global'
    const res = await executeTool(
      'recall_memory',
      JSON.stringify({ query: '秘密暗号' }),
      { roleId: 'role-session-b' },
    )
    expect(res.ok).toBe(true)
    if (!res.ok) throw new Error(res.error)
    expect(res.result).toContain('白鸽')
    expect(res.result).not.toContain('蓝鲸')
  })

  it('解析对话后心情/羁绊演进与异步牵挂定时，且桌宠点击写入主进程感知记录', () => {
    expect(relationshipStageFromBond(0)).toBe('初识')
    expect(relationshipStageFromBond(20)).toBe('熟悉')
    expect(relationshipStageFromBond(50)).toBe('信赖')
    expect(relationshipStageFromBond(95)).toBe('亲密')

    const shift = parseExtractedStateShift(
      JSON.stringify({
        facts: [],
        stories: [],
        state_shift: {
          mood: '温柔牵挂',
          bond_delta: 5,
          follow_up: {
            after_minutes: 60,
            topic: '用户说去睡一小时午觉，到点叫醒并问问精神好点没',
          },
        },
      }),
    )
    expect(shift).toEqual({
      mood: '温柔牵挂',
      bondDelta: 3,
      followUp: {
        afterMinutes: 60,
        topic: '用户说去睡一小时午觉，到点叫醒并问问精神好点没',
      },
    })

    notifyUserActivityOnRole('role-touch-test', 'touch')
    const logs = memoryDb.listLifeLogs('role-touch-test', { kind: 'observation', limit: 5 })
    expect(logs.some((l) => l.content.includes('轻轻点触了桌宠形象'))).toBe(true)
  })
})
