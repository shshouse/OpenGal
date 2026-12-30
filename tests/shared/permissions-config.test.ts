import { describe, expect, it } from 'vitest'
import {
  clearRolePermissionOverrides,
  countRolePermissionOverrides,
  DEFAULT_PERMISSION_FLAGS,
  hasAnyEffectivePermission,
  migrateLegacyPresetMultimodal,
  normalizePermissionsConfig,
  patchRolePermissionOverride,
  resolveRolePermissions,
} from '@shared/app/permissions'
import { normalizeWitnessConfig, type AppConfig, type LLMPreset } from '@shared/app/config'
import { mergeAppConfigPatch } from '../../src/main/services/config/mergePatch'
import { shouldAutoProbeVision } from '../../src/main/services/llm/visionProbe'

describe('角色权限领域模型与配置兼容迁移', () => {
  it('默认基线对按需看屏幕等交互能力开启，对后台常驻观察与陪伴见证保持关闭', () => {
    expect(DEFAULT_PERMISSION_FLAGS).toEqual({
      screenCapture: true,
      screenWatch: false,
      witness: false,
      foregroundWindow: true,
      fileSearch: true,
      webAccess: true,
      roleActions: true,
      mcpPlugins: true,
    })
  })

  it('旧配置缺少 permissions 时，自动从 legacy screen.watch 与 witness.enabled 继承全局默认值', () => {
    const migrated = normalizePermissionsConfig(undefined, {
      screenWatch: true,
      witnessEnabled: true,
    })
    expect(migrated.defaults.screenWatch).toBe(true)
    expect(migrated.defaults.witness).toBe(true)
    expect(migrated.defaults.screenCapture).toBe(true)
    expect(migrated.byRole).toEqual({})
  })

  it('过滤 byRole 中的非布尔脏数据并清理空覆盖对象，确保自定义项计数准确', () => {
    const normalized = normalizePermissionsConfig({
      defaults: { screenCapture: false },
      byRole: {
        kaltsit: { screenCapture: true, fileSearch: 'yes' as unknown as boolean },
        emptyRole: { webAccess: undefined, unknownKey: true } as unknown,
      },
    })

    expect(normalized.defaults.screenCapture).toBe(false)
    expect(normalized.byRole).toEqual({
      kaltsit: { screenCapture: true },
    })
    expect(countRolePermissionOverrides(normalized, 'kaltsit')).toBe(1)
    expect(countRolePermissionOverrides(normalized, 'emptyRole')).toBe(0)
  })

  it('支持单角色覆盖、继承全局与清空全部覆盖，不同角色互不干扰', () => {
    let perms = normalizePermissionsConfig(undefined)
    perms = patchRolePermissionOverride(perms, 'kaltsit', 'witness', true)
    perms = patchRolePermissionOverride(perms, 'untrusted', 'fileSearch', false)
    perms = patchRolePermissionOverride(perms, 'untrusted', 'screenCapture', false)

    expect(resolveRolePermissions(perms, 'kaltsit').witness).toBe(true)
    expect(resolveRolePermissions(perms, 'untrusted').witness).toBe(false)
    expect(resolveRolePermissions(perms, 'untrusted').fileSearch).toBe(false)
    expect(resolveRolePermissions(perms, 'untrusted').screenCapture).toBe(false)
    expect(resolveRolePermissions(perms, 'kaltsit').fileSearch).toBe(true)

    expect(hasAnyEffectivePermission(perms, 'witness', ['untrusted'])).toBe(false)
    expect(hasAnyEffectivePermission(perms, 'witness', ['untrusted', 'kaltsit'])).toBe(true)

    // 切回跟随全局时自动移除该键；最后一个键移除后删除角色空对象
    perms = patchRolePermissionOverride(perms, 'kaltsit', 'witness', 'inherit')
    expect(countRolePermissionOverrides(perms, 'kaltsit')).toBe(0)
    expect(perms.byRole.kaltsit).toBeUndefined()

    perms = clearRolePermissionOverrides(perms, 'untrusted')
    expect(countRolePermissionOverrides(perms, 'untrusted')).toBe(0)
    expect(resolveRolePermissions(perms, 'untrusted')).toEqual(DEFAULT_PERMISSION_FLAGS)
  })

  it('迁移历史遗留的 DeepSeek V4.1 Flash 预设识图标记，但保留用户手动指定的 manual 值', () => {
    const presets: LLMPreset[] = [
      {
        id: 'builtin_deepseek_v41_flash',
        label: 'DeepSeek-V4.1-Flash',
        baseURL: 'https://api.deepseek.com',
        apiKey: '',
        modelName: 'deepseek-v4.1-flash-expires-on-0910',
        multimodal: false,
      },
      {
        id: 'preset_cloned_v41',
        label: 'deepseek-v4.1-flash-expires-on-0910',
        baseURL: 'https://api.deepseek.com',
        apiKey: 'sk-test',
        modelName: 'deepseek-v4.1-flash-expires-on-0910',
        multimodal: false,
      },
      {
        id: 'preset_manual_off',
        label: '手动关闭识图的 DeepSeek',
        baseURL: 'https://api.deepseek.com',
        apiKey: 'sk-test',
        modelName: 'deepseek-v4.1-flash-expires-on-0910',
        multimodal: false,
        multimodalSource: 'manual',
      },
    ]

    const migrated = migrateLegacyPresetMultimodal(presets)
    expect(migrated[0]?.multimodal).toBe(true)
    expect(migrated[1]?.multimodal).toBe(true)
    expect(migrated[2]?.multimodal).toBe(false)
    expect(migrated[2]?.multimodalSource).toBe('manual')
  })

  it('normalizeWitnessConfig 保留 paused 运行态暂停标记', () => {
    expect(normalizeWitnessConfig({ enabled: true, paused: true }).paused).toBe(true)
    expect(normalizeWitnessConfig({ enabled: true }).paused).toBe(false)
  })

  it('单角色开启陪伴见证后点击桌宠暂停或改关键词不会把全局默认 witness 提权为 true，且为另一角色新开见证时自动解除暂停', () => {
    const baseCfg = {
      uiLanguage: 'zh',
      theme: 'dark',
      subtitles: { mode: 'translated', targetLanguage: 'system' },
      llm: {
        baseURL: 'https://api.deepseek.com',
        apiKey: 'sk-test',
        modelName: 'deepseek-flash',
        multimodal: true,
        multimodalSource: 'manual',
        visionCheckedFor: 'https://api.deepseek.com|deepseek-flash',
      },
      memory: { injectCharCap: 8000, batchTurns: 8, idleMinutes: 5, fallbackHours: 12, briefMode: 'hybrid' },
      tts: {
        enabled: false,
        provider: 'genie',
        baseURL: 'http://127.0.0.1:39880',
        gptModelRelPath: '',
        sovitsModelRelPath: '',
        characterName: '',
        onnxModelDir: '',
        referenceAudioRelPath: '',
        referenceText: '',
        referenceLanguage: 'ja',
        outputLanguage: 'ja',
        speedFactor: 1,
        textSplitMethod: 'cut5',
      },
      asr: {
        enabled: false,
        engine: 'sherpa',
        mode: 'offline',
        modelPath: '',
        language: 'zh',
        sampleRate: 16000,
        autoSend: true,
        deviceId: '',
        hotwords: [],
        vadSilenceMs: 600,
        directorEnabled: false,
        directorMode: 'agent',
        directorDirectSpeech: false,
        directorScreenContext: false,
        directorCooldownSec: 20,
        directorInitiativeEnabled: false,
        directorInitiativePerHour: 3,
        directorIdleMinutes: 10,
      },
      model: null,
      activeRoleId: 'kaltsit',
      runningRoles: { kaltsit: true },
      showLive2D: true,
      tools: { webSearch: { provider: 'local', tavilyKey: '' }, fileSearchDirs: [] },
      gameMode: { enabled: true, games: [] },
      startup: { greetingEnabled: true },
      screen: { excludeSelf: true, watch: false },
      witness: normalizeWitnessConfig({ enabled: false }),
      permissions: normalizePermissionsConfig(undefined),
    } satisfies AppConfig

    // 1. 仅为 kaltsit 单独开启 witness（全局默认仍为 false）
    const step1 = mergeAppConfigPatch(baseCfg, {
      permissions: patchRolePermissionOverride(baseCfg.permissions, 'kaltsit', 'witness', true),
    })
    expect(step1.permissions.defaults.witness).toBe(false)
    expect(step1.permissions.byRole.kaltsit?.witness).toBe(true)
    expect(step1.witness.enabled).toBe(true)

    // 2. 桌宠点击「见证中」发送 { witness: { ...step1.witness, paused: true } }
    const step2 = mergeAppConfigPatch(step1, {
      witness: { ...step1.witness, paused: true },
    })
    expect(step2.witness.paused).toBe(true)
    expect(step2.permissions.defaults.witness).toBe(false)
    expect(step2.permissions.byRole.kaltsit?.witness).toBe(true)

    // 3. 修改隐私屏蔽词同样不得污染 defaults.witness
    const step3 = mergeAppConfigPatch(step2, {
      witness: { ...step2.witness, excludeKeywords: ['密码', '微信'] },
    })
    expect(step3.permissions.defaults.witness).toBe(false)

    // 4. 在暂停态下为另一角色 other 开启 witness 时，自动解除 paused
    const step4 = mergeAppConfigPatch(step3, {
      permissions: patchRolePermissionOverride(step3.permissions, 'other', 'witness', true),
    })
    expect(step4.witness.paused).toBe(false)
    expect(step4.permissions.defaults.witness).toBe(false)

    // 5. 模型从手动「不支持」切回「自动检测」时清除旧 manual 锁死值并允许重新探测
    const step5 = mergeAppConfigPatch(
      {
        ...step4,
        llm: {
          ...step4.llm,
          multimodal: false,
          multimodalSource: 'manual',
          visionCheckedFor: 'https://api.deepseek.com|deepseek-flash',
        },
      },
      {
        llm: {
          baseURL: 'https://api.deepseek.com',
          apiKey: 'sk-test',
          modelName: 'deepseek-flash',
          multimodalSource: 'auto',
          visionCheckedFor: '',
        },
      },
    )
    expect(step5.llm.multimodal).toBeUndefined()
    expect(shouldAutoProbeVision(step5.llm)).toBe(true)
  })
})
