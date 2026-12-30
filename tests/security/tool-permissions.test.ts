import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createDefaultPermissionsConfig,
  patchRolePermissionOverride,
  type PermissionsConfig,
} from '@shared/app/permissions'
import { buildSystemPrompt } from '@shared/role/prompt'
import type { RoleCard } from '@shared/role'

const mockState = vi.hoisted(() => ({
  permissions: null as PermissionsConfig | null,
  activeRoleId: 'kaltsit' as string | null,
  excludeKeywords: ['密码', '1Password', '网银'] as string[],
  foreground: null as { app: string; title: string; fullscreen: boolean } | null,
  getSourcesCalls: 0,
}))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => `/mock/${name}`,
    getPreferredSystemLanguages: () => ['zh-CN'],
    getLocale: () => 'zh-CN',
  },
  desktopCapturer: {
    getSources: vi.fn(async () => {
      mockState.getSourcesCalls += 1
      return [
        {
          id: 'screen:1:0',
          display_id: '1',
          thumbnail: { toPNG: () => Buffer.from('fake-png') },
        },
      ]
    }),
  },
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ id: 1 }),
    getPrimaryDisplay: () => ({ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getAllDisplays: () => [],
  },
  powerMonitor: {
    getSystemIdleTime: () => 0,
    on: () => {},
  },
}))

vi.mock('../../src/main/services/config/store', () => ({
  readConfig: () => ({
    activeRoleId: mockState.activeRoleId,
    runningRoles: { kaltsit: true },
    llm: {
      baseURL: 'https://api.deepseek.com',
      apiKey: 'sk-test',
      modelName: 'deepseek-flash',
      multimodal: true,
    },
    tools: {
      webSearch: { provider: 'local', tavilyKey: '' },
      fileSearchDirs: [],
    },
    gameMode: { enabled: true, games: ['明日方舟'] },
    screen: { excludeSelf: true, watch: false },
    witness: {
      enabled: false,
      paused: false,
      captureIntervalSec: 5,
      judgeIntervalSec: 120,
      displayIds: [],
      excludeKeywords: mockState.excludeKeywords,
      sessionGapMin: 10,
    },
    permissions: mockState.permissions ?? createDefaultPermissionsConfig(),
  }),
  onConfigWritten: () => () => {},
}))

vi.mock('../../src/main/services/perception/envContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/services/perception/envContext')>()
  return {
    ...actual,
    sampleForegroundNow: () => mockState.foreground,
    isForegroundExcluded: (keywords?: readonly string[]) =>
      actual.shouldExcludeWindow(mockState.foreground, keywords ?? mockState.excludeKeywords),
  }
})

import { registerBuiltinTools } from '../../src/main/services/tools/builtin'
import { executeTool, getToolDefinitions, registerTool, unregisterTool } from '../../src/main/services/tools/registry'

const sampleCard: RoleCard = {
  id: 'kaltsit',
  name: '凯尔希',
  displayName: "凯尔希 Kal'tsit",
  language: 'ja',
  windowMode: 'mate',
  performance: { mode: 'none' },
  persona: {
    description: '罗德岛医疗部门负责人',
    personality: '冷静克制',
  },
}

describe('角色级工具权限过滤、执行拦截与隐私窗口屏蔽', () => {
  beforeEach(() => {
    mockState.permissions = createDefaultPermissionsConfig()
    mockState.activeRoleId = 'kaltsit'
    mockState.foreground = { app: 'Code.exe', title: 'OpenGal - Visual Studio Code', fullscreen: false }
    mockState.getSourcesCalls = 0
    registerBuiltinTools()
  })

  it('按角色权限过滤发往模型的工具列表，并对明确不支持识图的模型隐藏视觉截屏工具', () => {
    let perms = createDefaultPermissionsConfig()
    perms = patchRolePermissionOverride(perms, 'untrusted', 'screenCapture', false)
    perms = patchRolePermissionOverride(perms, 'untrusted', 'fileSearch', false)
    perms = patchRolePermissionOverride(perms, 'untrusted', 'roleActions', false)
    perms = patchRolePermissionOverride(perms, 'untrusted', 'mcpPlugins', false)
    mockState.permissions = perms

    registerTool(
      {
        type: 'function',
        function: {
          name: 'demo_plugin__ping',
          description: '测试插件工具',
          parameters: { type: 'object', properties: {} },
        },
      },
      async () => 'pong',
      { permission: 'mcpPlugins' },
    )

    try {
      const trustedNames = getToolDefinitions('companion', {
        roleId: 'kaltsit',
        multimodal: true,
      }).map((t) => t.function.name)
      expect(trustedNames).toContain('screenshot')
      expect(trustedNames).toContain('look_screen')
      expect(trustedNames).toContain('local_file_search')
      expect(trustedNames).toContain('recall_scene')
      expect(trustedNames).toContain('demo_plugin__ping')

      const untrustedNames = getToolDefinitions('companion', {
        roleId: 'untrusted',
        multimodal: true,
      }).map((t) => t.function.name)
      expect(untrustedNames).not.toContain('screenshot')
      expect(untrustedNames).not.toContain('look_screen')
      expect(untrustedNames).not.toContain('local_file_search')
      expect(untrustedNames).not.toContain('recall_memory')
      expect(untrustedNames).not.toContain('recall_scene')
      expect(untrustedNames).not.toContain('demo_plugin__ping')
      expect(untrustedNames).toContain('web_search')

      // 主模型明确不支持识图（multimodal === false）时不暴露 screenshot / look_screen
      const nonVisionNames = getToolDefinitions('companion', {
        roleId: 'kaltsit',
        multimodal: false,
      }).map((t) => t.function.name)
      expect(nonVisionNames).not.toContain('screenshot')
      expect(nonVisionNames).not.toContain('look_screen')
    } finally {
      unregisterTool('demo_plugin__ping')
    }
  })

  it('执行层二次校验角色权限，关闭后拒绝调用', async () => {
    mockState.permissions = patchRolePermissionOverride(
      createDefaultPermissionsConfig(),
      'untrusted',
      'fileSearch',
      false,
    )

    const blocked = await executeTool('local_file_search', '{"query":"secret"}', {
      roleId: 'untrusted',
    })
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) {
      expect(blocked.error).toContain('未开启')
    }
  })

  it('前台处于敏感隐私窗口（如 1Password、网银）时，screenshot 与 look_screen 直接拦截且不调用 desktopCapturer', async () => {
    mockState.foreground = {
      app: '1Password.exe',
      title: '1Password - 主密码库',
      fullscreen: false,
    }

    const shotRes = await executeTool('screenshot', '{}', { roleId: 'kaltsit' })
    expect(shotRes.ok).toBe(true)
    if (shotRes.ok) {
      expect(shotRes.result).toContain('隐私保护')
    }
    expect(mockState.getSourcesCalls).toBe(0)

    const lookRes = await executeTool('look_screen', '{"seconds":5}', { roleId: 'kaltsit' })
    expect(lookRes.ok).toBe(true)
    if (lookRes.ok) {
      expect(lookRes.result).toContain('隐私保护')
    }
    expect(mockState.getSourcesCalls).toBe(0)
  })

  it('提示词仅在角色具备 screenshot 工具时写入看屏幕规则，并覆盖「你能看到我的屏幕吗 / 看不到吗」确认提问', () => {
    const withScreen = buildSystemPrompt(sampleCard, [], undefined, true, [], {
      toolNames: new Set(['screenshot', 'recall_memory']),
    })
    expect(withScreen).toContain('你能看到我的屏幕吗')
    expect(withScreen).toContain('看不到吗')
    expect(withScreen).toContain('screenshot')

    const withoutScreen = buildSystemPrompt(sampleCard, [], undefined, true, [], {
      toolNames: new Set(['recall_memory']),
    })
    expect(withoutScreen).not.toContain('screenshot')
    expect(withoutScreen).toContain('recall_memory')
  })
})
