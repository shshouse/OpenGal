import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEFAULT_WITNESS_CONFIG } from '@shared/app/config'
import { createDefaultPermissionsConfig, patchRolePermissionOverride } from '@shared/app/permissions'
import type { AppConfig } from '@shared/types'
import { SETTINGS_SECTIONS } from '../../src/renderer/src/shell/sections'
import { PermissionsSettings } from '../../src/renderer/src/features/settings/PermissionsSettings'
import { EnvironmentSettings } from '../../src/renderer/src/features/settings/EnvironmentSettings'

const FORBIDDEN_UI_JARGON = [
  '接口',
  '字段',
  '缓存',
  '服务端',
  '客户端',
  '数据库',
  '策略',
  '状态码',
  '元数据',
  '后端',
]

const EMOJI_RE = /\p{Extended_Pictographic}/u

function makeSampleConfig(): AppConfig {
  let permissions = createDefaultPermissionsConfig()
  permissions = patchRolePermissionOverride(permissions, 'kaltsit', 'witness', true)
  return {
    uiLanguage: 'zh',
    theme: 'dark',
    subtitles: { mode: 'translated', targetLanguage: 'system' },
    llm: {
      baseURL: 'https://api.deepseek.com',
      apiKey: 'sk-test',
      modelName: 'deepseek-flash',
      multimodal: true,
      visionCheckedFor: 'https://api.deepseek.com|deepseek-flash',
    },
    memory: {
      injectCharCap: 8000,
      batchTurns: 8,
      idleMinutes: 5,
      fallbackHours: 12,
      briefMode: 'hybrid',
    },
    tts: {
      enabled: true,
      provider: 'genie',
      baseURL: 'http://127.0.0.1:39880',
      gptModelRelPath: '',
      sovitsModelRelPath: '',
      characterName: 'kaltsit',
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
    tools: {
      webSearch: { provider: 'local', tavilyKey: '' },
      fileSearchDirs: ['D:\\WorkDocs'],
    },
    gameMode: { enabled: true, games: ['明日方舟'] },
    startup: { greetingEnabled: true },
    screen: { excludeSelf: true, watch: false },
    witness: { ...DEFAULT_WITNESS_CONFIG, paused: true },
    permissions,
  }
}

describe('权限与工具独立设置页渲染与文案合规检查', () => {
  it('设置菜单在语音识别之后包含独立的「权限与工具」分页', () => {
    const found = SETTINGS_SECTIONS.find((item) => item.value === 'permissions')
    expect(found).toEqual({ value: 'permissions', label: '权限与工具' })
  })

  it('PermissionsSettings 与收敛后的 EnvironmentSettings 完整渲染核心分区且无冗余保存按钮或违禁实现词', () => {
    const cfg = makeSampleConfig()
    const permHtml = renderToStaticMarkup(
      React.createElement(PermissionsSettings, {
        config: cfg,
        initialRoleId: 'kaltsit',
        onSave: async () => {},
      }),
    )

    expect(permHtml).toContain('全局默认')
    expect(permHtml).toContain('支持识图')
    expect(permHtml).toContain('按需查看屏幕')
    expect(permHtml).toContain('后台屏幕动静感知')
    expect(permHtml).toContain('陪伴见证记录')
    expect(permHtml).toContain('前台应用感知')
    expect(permHtml).toContain('本地文件名检索')
    expect(permHtml).toContain('联网搜索与网页读取')
    expect(permHtml).toContain('继续见证')

    const envHtml = renderToStaticMarkup(
      React.createElement(EnvironmentSettings, {
        config: cfg,
        onSave: async () => {},
      }),
    )

    expect(envHtml).toContain('游戏模式')
    expect(envHtml).toContain('存储')
    expect(envHtml).not.toContain('联网搜索')
    expect(envHtml).not.toContain('文件搜索目录')

    for (const html of [permHtml, envHtml]) {
      const visibleText = html.replace(/<[^>]+>/g, ' ')
      expect(EMOJI_RE.test(visibleText)).toBe(false)
      for (const word of FORBIDDEN_UI_JARGON) {
        expect(visibleText, `可见界面文案不得出现实现黑话「${word}」`).not.toContain(word)
      }
    }

    for (const rel of [
      'src/renderer/src/features/settings/PermissionsSettings.tsx',
      'src/renderer/src/features/settings/EnvironmentSettings.tsx',
      'src/renderer/src/features/settings/WitnessSettings.tsx',
    ]) {
      const raw = fs.readFileSync(path.resolve(rel), 'utf-8')
      expect(EMOJI_RE.test(raw), `${rel} 不得包含 emoji`).toBe(false)
      if (rel.includes('PermissionsSettings') || rel.includes('EnvironmentSettings')) {
        expect(raw, `${rel} Enter 提交需包含中文输入法 isComposing 保护`).toContain('isComposing')
      }
    }
  })
})
