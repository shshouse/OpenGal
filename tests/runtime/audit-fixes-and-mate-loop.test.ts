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
    memory: { injectCharCap: 8000, batchTurns: 8, idleMinutes: 5, fallbackHours: 12, briefMode: 'hybrid' },
  }),
  writeConfig: () => undefined,
}))

import { MainHeader } from '../../src/renderer/src/shell/MainHeader'
import { WindowControls } from '../../src/renderer/src/shell/WindowControls'
import { RoleModeSwitch } from '../../src/renderer/src/features/role/RoleModeSwitch'
import {
  cardinalityOf,
  isCoreProfileMemory,
  resolveCurrent,
  type Memory,
} from '../../src/main/services/memory/model/model'
import { assembleBlock } from '../../src/main/services/memory/recall/recall'
import * as memoryDb from '../../src/main/services/memory/db'
import { applyCandidates, buildMemoryBlock, loadFacts } from '../../src/main/services/memory'
import { buildDynamicContextBlock } from '../../src/shared/role/prompt'
import { DEFAULT_CONTEXT_BUDGET } from '../../src/main/services/runtime/roleSession'
import { executeTool, getToolDefinitions, initTools } from '../../src/main/services/tools'
import { evaluateWakeGate } from '../../src/shared/presence/wakeGate'

describe('架构审计闭环、核心画像常驻与 Agent/Life 双模式回归测试', () => {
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

  it('无边框窗口控制区不被标题栏拖拽区覆盖，且 App 根层将 WindowControls 置于末尾并保留 Agent/Life 标识', () => {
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
    expect(appSource).toContain('<RoleModeSwitch')
    const modeSwitchHtml = renderToStaticMarkup(
      React.createElement(RoleModeSwitch, { value: 'agent', onChange: () => {} }),
    )
    expect(modeSwitchHtml).toContain('Agent')
    expect(modeSwitchHtml).toContain('Life')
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

  it('核心用户画像与相处默契在 hybrid 向量模式下 100% 常驻上下文，远期弱相关记忆折叠为可检索主题', () => {
    const now = Date.UTC(2026, 11, 16, 12, 0)
    const makeFact = (id: string, entity: Memory['entity'], attribute: string, text: string): Memory => ({
      id,
      roleId: 'kaltsit',
      kind: 'fact',
      episodeKind: null,
      text,
      entity,
      subject: entity === 'relationship' ? '我们' : '用户',
      attribute,
      value: text,
      negated: false,
      importance: 8,
      source: 'user_statement',
      state: 'active',
      happenedAt: null,
      dueAt: null,
      validFrom: new Date(now).toISOString(),
      invalidAt: null,
      confirmedAt: now,
      evidence: { reinforce: 0, negate: 0 },
      pinned: false,
      frozen: false,
      embedding: null,
      createdAt: now,
    })

    const genderFact = makeFact('f1', 'user', '性别', '用户是男生')
    const careerFact = makeFact('f2', 'user', '职业', '用户在做独立软件开发')
    const likeFact = makeFact('f3', 'user', '核心喜好', '用户喜欢冰美式')
    const relFact = makeFact('f4', 'relationship', '相处方式', '两人习惯互损不讲客套话')
    const distantMovie = makeFact('f5', 'user', '看过的电影', '三个月前聊过星际穿越')

    expect(isCoreProfileMemory(genderFact)).toBe(true)
    expect(isCoreProfileMemory(relFact)).toBe(true)
    expect(isCoreProfileMemory(distantMovie)).toBe(false)

    // 模拟当前单句「今晚吃啥」与以上记忆的向量余弦相似度全部为 0
    const block =
      assembleBlock(
        [genderFact, careerFact, likeFact, relFact, distantMovie],
        '今晚吃啥',
        {
          charCap: 900,
          now,
          relevance: () => 0,
          briefMode: 'hybrid',
        },
      ) ?? ''

    expect(block).toContain('用户是男生')
    expect(block).toContain('独立软件开发')
    expect(block).toContain('冰美式')
    expect(block).toContain('习惯互损不讲客套话')
    expect(block).not.toContain('星际穿越')
    expect(block).toContain('可以细查的主题：看过的电影')
  })

  it('Life -> Chat 动态尾部注入近期日记轨迹，且全局默认上下文窗口保持 1M (1,048,576)', () => {
    const block = buildDynamicContextBlock({
      selfState: {
        mood: '专注',
        energy: 82,
        relationshipStage: '老搭档',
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
    expect(DEFAULT_CONTEXT_BUDGET).toBe(1_048_576)
  })

  it('Agent 桌宠模式喊名字开启 30s 免唤醒连聊并过滤旁白，工具执行按会话 roleId 隔离记忆', async () => {
    const ignored = evaluateWakeGate({
      utterance: '中路有人快撤',
      now: 1000,
      activeUntil: 0,
      roleNames: ['大肥鱼'],
      requireWakeWord: true,
      windowMs: 30_000,
    })
    expect(ignored.allowed).toBe(false)

    const woken = evaluateWakeGate({
      utterance: '大肥鱼，帮我看眼这个',
      now: 2000,
      activeUntil: 0,
      roleNames: ['大肥鱼'],
      requireWakeWord: true,
      windowMs: 30_000,
    })
    expect(woken.allowed).toBe(true)
    expect(woken.reason).toBe('wake-word')

    const followUp = evaluateWakeGate({
      utterance: '右边那行报错是什么',
      now: 15_000,
      activeUntil: woken.nextActiveUntil,
      roleNames: ['大肥鱼'],
      requireWakeWord: true,
      windowMs: 30_000,
    })
    expect(followUp.allowed).toBe(true)
    expect(followUp.reason).toBe('active-window')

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
})
