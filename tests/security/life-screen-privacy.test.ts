import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createDefaultPermissionsConfig,
  patchRolePermissionOverride,
  type PermissionsConfig,
} from '@shared/app/permissions'
import type { RoleCardEntry } from '@shared/types'

const state = vi.hoisted(() => ({
  permissions: null as PermissionsConfig | null,
  configListener: null as (() => void) | null,
  screenWatchCalls: [] as boolean[],
  lifeLogs: [] as Array<{ roleId: string; kind: string; title: string; content: string }>,
  foregroundExcluded: false,
}))

const sampleCard: RoleCardEntry = {
  id: 'kaltsit',
  name: '凯尔希',
  displayName: "凯尔希 Kal'tsit",
  language: 'ja',
  mode: 'life',
  windowMode: 'mate',
  rootPath: '/roles/kaltsit',
  folderName: 'kaltsit',
  performance: { mode: 'none' },
  persona: { description: '医疗负责人', personality: '冷静' },
}

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
}))

vi.mock('../../src/main/services/config/store', () => ({
  readConfig: () => ({
    activeRoleId: 'kaltsit',
    runningRoles: { kaltsit: true },
    llm: {
      baseURL: 'https://api.deepseek.com',
      apiKey: 'sk-test',
      modelName: 'deepseek-flash',
      multimodal: true,
    },
    screen: { excludeSelf: true, watch: false },
    witness: {
      enabled: false,
      paused: false,
      captureIntervalSec: 5,
      judgeIntervalSec: 120,
      displayIds: [],
      excludeKeywords: ['1Password'],
      sessionGapMin: 10,
    },
    permissions: state.permissions ?? createDefaultPermissionsConfig(),
  }),
  writeConfig: () => {},
  onConfigWritten: (cb: () => void) => {
    state.configListener = cb
    return () => {
      if (state.configListener === cb) state.configListener = null
    }
  },
}))

vi.mock('../../src/main/services/role/cardLoader', () => ({
  listOwnedRoleCards: () => [sampleCard],
  getOwnedRoleCard: (id: string) => (id === 'kaltsit' ? sampleCard : null),
}))

vi.mock('../../src/main/services/memory/db', () => ({
  memoryDbReady: async () => {},
  getRoleState: () => ({
    mood: 'neutral',
    energy: 80,
    relationshipStage: '搭档',
    currentActivity: '待命',
    shortTermGoal: '',
    nextTickAt: null,
    updatedAt: Date.now(),
  }),
  patchRoleState: () => {},
  listLifeLogs: () => [],
  appendLifeLog: (roleId: string, entry: { kind: string; title: string; content: string }) => {
    state.lifeLogs.push({ roleId, ...entry })
  },
  listSummaries: () => [],
  listUnarchivedMessages: () => [],
  messageRowToChatMessage: (x: unknown) => x,
  saveChatMessages: () => [1],
  sleepRoleDb: () => {},
}))

vi.mock('../../src/main/services/memory', () => ({
  getMemoryBlock: async () => '',
}))

vi.mock('../../src/main/services/role/roleLogs', () => ({
  appendRoleLog: () => {},
}))

vi.mock('../../src/main/services/tts/client', () => ({
  warmupTTS: async () => false,
}))

vi.mock('../../src/main/services/perception/screenWatch', () => ({
  isScreenWatchEnabled: () => true,
  lookAtScreen: async () => ({ png: 'data:image/png;base64,AAAA', frames: [] }),
  setScreenWatchEnabled: (next: boolean) => {
    state.screenWatchCalls.push(next)
  },
}))

vi.mock('../../src/main/services/perception/envContext', () => ({
  isForegroundExcluded: () => state.foregroundExcluded,
  getEnvSnapshotForRole: () => ({
    timeText: '2026年12月28日 23:00',
    idleSeconds: 5,
    justReturned: false,
    awayMinutes: 0,
    game: null,
    foreground: { app: '1Password.exe', title: '1Password - 主密码库', fullscreen: false },
    screen: null,
  }),
}))

vi.mock('../../src/main/services/llm/client', () => ({
  callLLM: async () => ({
    content: JSON.stringify({
      thought: '看看博士在忙什么',
      mood: 'neutral',
      energyDelta: 0,
      activity: '观察桌面',
      action: { type: 'observe_screen' },
      nextTickSec: 180,
    }),
  }),
}))

import {
  executeLifeTick,
  initRoleRuntimePool,
  shutdownRoleRuntimePool,
} from '../../src/main/services/runtime/roleRuntimePool'

describe('Life 自主循环屏幕隐私保护与配置变更流同步', () => {
  beforeEach(() => {
    state.permissions = patchRolePermissionOverride(
      createDefaultPermissionsConfig(),
      'kaltsit',
      'screenWatch',
      true,
    )
    state.configListener = null
    state.screenWatchCalls = []
    state.lifeLogs = []
    state.foregroundExcluded = true
  })

  afterEach(() => {
    shutdownRoleRuntimePool()
  })

  it('onConfigWritten 变更权限时自动同步后台 screenWatch 采集流启停', async () => {
    await initRoleRuntimePool()
    expect(state.configListener).not.toBeNull()

    state.screenWatchCalls = []
    state.permissions = createDefaultPermissionsConfig()
    state.configListener?.()

    expect(state.screenWatchCalls).toContain(false)
  })

  it('Life 模式 observe_screen 命中敏感隐私窗口时直接静默跳过，不把敏感窗口标题写入 life_logs', async () => {
    await initRoleRuntimePool()
    state.lifeLogs = []

    // Tick 决策开始时不在敏感窗口，执行 observe_screen 瞬间用户切到了 1Password
    state.foregroundExcluded = false
    let tickChecked = false
    state.foregroundExcluded = false
    // 用 getter 模拟第 1 次（canObserveScreen）为 false，第 2 次（performScreenObservation）为 true
    let calls = 0
    Object.defineProperty(state, 'foregroundExcluded', {
      configurable: true,
      get() {
        calls += 1
        tickChecked = true
        return calls >= 2
      },
      set() {},
    })

    await executeLifeTick('kaltsit', true)
    expect(tickChecked).toBe(true)
    for (const log of state.lifeLogs) {
      expect(log.content).not.toContain('1Password')
      expect(log.content).not.toContain('主密码库')
    }

    Object.defineProperty(state, 'foregroundExcluded', {
      configurable: true,
      writable: true,
      value: false,
    })
  })
})
