import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createDefaultPermissionsConfig,
  patchRolePermissionOverride,
  type PermissionsConfig,
} from '@shared/app/permissions'

const mockState = vi.hoisted(() => ({
  permissions: null as PermissionsConfig | null,
  witnessEnabled: true,
  witnessPaused: false,
  multimodal: true as boolean | undefined,
  runningRoleIds: ['kaltsit', 'other'] as string[],
  persistedRoles: [] as string[][],
  spoolFrames: [] as Array<{ n: number; ts: number; jpegPath: string; metaPath: string }>,
  judgeHook: null as (() => void) | null,
}))

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
}))

vi.mock('../../src/main/services/config/store', () => ({
  readConfig: () => ({
    activeRoleId: 'kaltsit',
    runningRoles: Object.fromEntries(mockState.runningRoleIds.map((id) => [id, true])),
    llm: {
      baseURL: 'https://api.deepseek.com',
      apiKey: 'sk-test',
      modelName: 'deepseek-flash',
      multimodal: mockState.multimodal,
    },
    witness: {
      enabled: mockState.witnessEnabled,
      paused: mockState.witnessPaused,
      captureIntervalSec: 5,
      judgeIntervalSec: 120,
      displayIds: [],
      excludeKeywords: ['密码'],
      sessionGapMin: 10,
    },
    permissions: mockState.permissions ?? createDefaultPermissionsConfig(),
  }),
  onConfigWritten: () => () => {},
}))

vi.mock('../../src/main/services/runtime/roleRuntimePool', () => ({
  getRuntimePoolSnapshot: () => ({
    focusedRoleId: 'kaltsit',
    runningRoleIds: mockState.runningRoleIds,
    roles: {},
  }),
  onRuntimePoolChanged: () => () => {},
  setWitnessTodayProvider: () => {},
}))

vi.mock('../../src/main/services/witness/capture', () => ({
  WitnessCapturer: class {
    start(): void {}
    async stop(): Promise<void> {}
  },
}))

vi.mock('../../src/main/services/witness/digest', () => ({
  buildWitnessTodayLine: (roleId: string) => `今日见证：${roleId}`,
  digestClosedSession: async () => {},
  replayPendingWitnessDigests: async () => {},
}))

vi.mock('../../src/main/services/witness/spool', () => ({
  listSpoolFrames: () => mockState.spoolFrames,
  deleteSpoolFrames: () => {},
  capSpoolFrames: () => {},
  pruneOldSpoolFrames: () => {},
}))

vi.mock('../../src/main/services/witness/judge', () => ({
  judgeSpoolBatch: async () => {
    mockState.judgeHook?.()
    return {
      present: true,
      activity: '写代码',
      events: [{ frames: [1], kind: 'work', importance: 7, text: '重构权限模块' }],
      keep: [1],
      summary: '编写权限模块',
    }
  },
}))

vi.mock('../../src/main/services/witness/persist', () => ({
  persistJudgeResult: (roleIds: string[]) => {
    mockState.persistedRoles.push([...roleIds])
    return 1
  },
}))

import {
  evaluateWitnessState,
  getEligibleWitnessRoleIds,
  getWitnessStatus,
  getWitnessTodayLine,
  shutdownWitnessService,
} from '../../src/main/services/witness'

describe('陪伴见证按角色权限过滤与桌宠无损暂停', () => {
  beforeEach(() => {
    let perms = createDefaultPermissionsConfig()
    perms = patchRolePermissionOverride(perms, 'kaltsit', 'witness', true)
    mockState.permissions = perms
    mockState.witnessEnabled = true
    mockState.witnessPaused = false
    mockState.multimodal = true
    mockState.runningRoleIds = ['kaltsit', 'other']
    mockState.persistedRoles = []
    mockState.spoolFrames = []
    mockState.judgeHook = null
    shutdownWitnessService()
  })

  it('全局默认关闭时，仅筛选单角色覆盖开启了 witness 的运行中角色参与见证，其他角色不接收今日见证简报', () => {
    expect(getEligibleWitnessRoleIds()).toEqual(['kaltsit'])
    expect(getWitnessStatus()).toEqual({ active: true, enabled: true })
    expect(getWitnessTodayLine('kaltsit')).toBe('今日见证：kaltsit')
    expect(getWitnessTodayLine('other')).toBeUndefined()
  })

  it('点击桌宠「见证中」写入 witness.paused = true 时立即停止采集并标记 paused-user，同时保留单角色 witness 覆盖配置', () => {
    mockState.witnessPaused = true
    expect(getWitnessStatus()).toEqual({
      active: false,
      enabled: true,
      reason: 'paused-user',
    })
    expect(mockState.permissions?.byRole.kaltsit?.witness).toBe(true)
  })

  it('已授权的角色当前未唤醒运行时返回 no-running-role，全部角色均未开启见证权限时返回 disabled', () => {
    mockState.runningRoleIds = ['other']
    expect(getWitnessStatus()).toEqual({
      active: false,
      enabled: true,
      reason: 'no-running-role',
    })

    mockState.permissions = createDefaultPermissionsConfig()
    mockState.witnessEnabled = false
    expect(getWitnessStatus()).toEqual({
      active: false,
      enabled: false,
      reason: 'disabled',
    })
  })

  it('主模型识图尚未完成首次自动探测（multimodal === undefined）时不误报 no-vision-model，明确为 false 时才拦截', () => {
    mockState.multimodal = undefined
    expect(getWitnessStatus().active).toBe(true)

    mockState.multimodal = false
    expect(getWitnessStatus()).toEqual({
      active: false,
      enabled: true,
      reason: 'no-vision-model',
    })
  })

  it('批量分析在途期间若用户撤销了最后一个角色的见证权限，分析返回后不再落库写入已撤权角色', async () => {
    mockState.spoolFrames = [{ n: 1, ts: 1000, jpegPath: '/tmp/1.jpg', metaPath: '/tmp/1.json' }]
    mockState.judgeHook = () => {
      mockState.permissions = createDefaultPermissionsConfig()
    }

    evaluateWitnessState()
    await new Promise((resolve) => setTimeout(resolve, 30))
    shutdownWitnessService()

    expect(mockState.persistedRoles).toEqual([])
  })
})
