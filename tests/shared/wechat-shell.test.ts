import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { LogEntry } from '../../src/shared/app/log'
import type { RoleCardEntry } from '../../src/shared/types'
import type { AppViewName } from '../../src/shared/ui/uiState'
import { MainHeader } from '../../src/renderer/src/shell/MainHeader'
import { NavRail } from '../../src/renderer/src/shell/NavRail'
import { SecondarySidebar } from '../../src/renderer/src/shell/SecondarySidebar'
import {
  MARKET_SORTS,
  ROLE_STUDIO_SECTIONS,
  SETTINGS_SECTIONS,
} from '../../src/renderer/src/shell/sections'
import { computeLogFilterStats } from '../../src/renderer/src/features/logs/logsFilterStore'

const sampleRole: RoleCardEntry = {
  id: 'miku',
  folderName: 'miku',
  name: 'Miku',
  displayName: '初音未来',
  mode: 'agent',
  windowMode: 'mate',
  persona: {
    description: '虚拟歌手',
    personality: '温和认真',
  },
  performance: {
    mode: 'sprite',
  },
  rootPath: '/roles/miku',
}

describe('微信三栏布局导航元数据与渲染契约', () => {
  it('设置与角色档案菜单键值完整且不含失效的 character 值', () => {
    const settingsValues = SETTINGS_SECTIONS.map((s) => s.value)
    expect(settingsValues).toEqual([
      'role',
      'display',
      'llm',
      'tts',
      'asr',
      'permissions',
      'plugins',
      'memory',
      'environment',
    ])
    expect(settingsValues).not.toContain('character')

    expect(ROLE_STUDIO_SECTIONS.map((s) => s.value)).toEqual([
      'status',
      'diary',
      'trace',
      'persona',
      'memory',
      'transfer',
    ])
    expect(MARKET_SORTS.map((s) => s.value)).toEqual([
      'latest',
      'updated',
      'downloads',
      'rating',
    ])
  })

  it('左一纯图标栏只展示图标导航，不展示独立创建角色一级导航项', () => {
    const html = renderToStaticMarkup(
      React.createElement(NavRail, {
        view: 'chat',
        onNavigate: () => {},
        activeRole: sampleRole,
        activeRunning: true,
        hasRoles: true,
        onOpenMate: () => {},
      }),
    )

    expect(html).toContain('aria-label="对话"')
    expect(html).toContain('aria-label="角色档案"')
    expect(html).toContain('aria-label="模组工坊"')
    expect(html).toContain('aria-label="模组市场"')
    expect(html).toContain('aria-label="桌面陪伴"')
    expect(html).toContain('aria-label="运行日志"')
    expect(html).toContain('aria-label="设置"')
    expect(html).toContain('border-r')
    expect(html).not.toContain('aria-label="创建角色"')
    expect(html).not.toContain('切换浅色主题')
  })

  it('七种视图下左二二级栏均稳定渲染对应菜单或列表', () => {
    const expectedByView: Array<[AppViewName, string[]]> = [
      ['chat', ['aria-label="搜索角色或消息"', 'aria-label="新建角色"', '初音未来']],
      ['create', ['aria-label="搜索角色或消息"', 'aria-label="新建角色"']],
      ['role', ['运行与状态', '日记本', '人设与口癖', '长期记忆']],
      ['workshop', ['aria-label="搜索草稿"', 'aria-label="新建草稿"']],
      ['market', ['最新发布', '下载最多', '全部']],
      ['settings', ['角色模板', '显示与字幕', '模型服务', '语音合成']],
      ['logs', ['aria-label="搜索日志"', '全部来源', '错误', '警告']],
    ]

    for (const [view, markers] of expectedByView) {
      const html = renderToStaticMarkup(
        React.createElement(SecondarySidebar, {
          view,
          roles: [sampleRole],
          activeRoleId: sampleRole.id,
          runningById: { miku: true },
          roleTab: 'status',
          settingsTab: 'role',
          onSelectRole: () => {},
          onCreateRole: () => {},
          onToggleRunning: () => {},
          onSelectRoleTab: () => {},
          onSelectSettingsTab: () => {},
        }),
      )
      for (const marker of markers) {
        expect(html, `view=${view} 缺少 ${marker}`).toContain(marker)
      }
    }
  })

  it('MainHeader 在需要避让右上角窗口按钮时应用 pr-36', () => {
    const reserved = renderToStaticMarkup(
      React.createElement(MainHeader, { reserveWindowControls: true }, '标题'),
    )
    const plain = renderToStaticMarkup(
      React.createElement(MainHeader, { reserveWindowControls: false }, '标题'),
    )
    expect(reserved).toContain('pr-36')
    expect(plain).toContain('pr-4')
    expect(plain).not.toContain('pr-36')
  })

  it('computeLogFilterStats 正确统计级别计数、来源分布与过滤结果', () => {
    const entries: LogEntry[] = [
      { id: '1', timestamp: 100, level: 'info', source: 'boot', message: '系统启动' },
      { id: '2', timestamp: 200, level: 'error', source: 'tts', message: '语音合成超时', details: 'ECONNREFUSED' },
      { id: '3', timestamp: 300, level: 'warn', source: 'tts', message: '语音重试中' },
    ]
    const stats = computeLogFilterStats(
      entries,
      new Set(['error', 'warn']),
      'tts',
      '语音',
    )
    expect(stats.counts).toEqual({ debug: 0, info: 0, warn: 1, error: 1 })
    expect(stats.filtered.map((item) => item.id)).toEqual(['3', '2'])
    expect(stats.sources).toEqual([
      ['tts', 2],
      ['boot', 1],
    ])
  })
})
