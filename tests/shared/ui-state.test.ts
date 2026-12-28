import { describe, expect, it } from 'vitest'
import {
  mergeUIState,
  normalizeSettingsTab,
  resolveStartupWindows,
  type UIState,
} from '../../src/shared/ui/uiState'

const base: UIState = {
  view: 'home',
  window: { x: 10, y: 20, width: 1200, height: 780, maximized: false },
  mate: { x: 30, y: 40, width: 320, height: 420, open: false },
  chat: { ratio: 0.5, collapsed: false },
  stageOpen: false,
  roleTab: 'status',
  settingsTab: 'role',
  market: { page: 1, sort: 'latest' },
}

describe('UI 状态合并', () => {
  it('分区补丁不会丢掉同分区其他字段', () => {
    const next = mergeUIState(base, { chat: { ratio: 0.6 } })
    expect(next.chat).toEqual({ ratio: 0.6, collapsed: false })
  })

  it('只改桌宠开关时保留位置和大小', () => {
    const next = mergeUIState(base, { mate: { open: true } })
    expect(next.mate).toMatchObject({ x: 30, y: 40, width: 320, height: 420, open: true })
  })

  it('顶层字段独立更新（含 stageOpen、roleTab、settingsTab）', () => {
    const next = mergeUIState(base, {
      view: 'settings',
      memorySearch: '生日',
      stageOpen: true,
      roleTab: 'diary',
      settingsTab: 'tts',
    })
    expect(next.view).toBe('settings')
    expect(next.memorySearch).toBe('生日')
    expect(next.stageOpen).toBe(true)
    expect(next.roleTab).toBe('diary')
    expect(next.settingsTab).toBe('tts')
    expect(next.window).toEqual(base.window)
  })

  it('没有旧分区时也能接收部分字段', () => {
    const next = mergeUIState({}, { mate: { open: true } })
    expect(next.mate).toEqual({ open: true })
  })

  it('旧版 settingsTab="character" 规范化为 "role"', () => {
    expect(normalizeSettingsTab(undefined)).toBe('role')
    expect(normalizeSettingsTab('character')).toBe('role')
    expect(normalizeSettingsTab('tts')).toBe('tts')
  })

  it('启动窗口按上次退出状态恢复，默认打开主窗口且不会出现零窗口静默启动', () => {
    // 1. 尚无角色：只开主窗口引导创建
    expect(resolveStartupWindows(false, { mate: { width: 380, height: 520, open: true } })).toEqual({
      main: true,
      mate: false,
    })
    // 2. 首次启动或从未开启过桌面模式：默认打开主窗口，绝不强塞桌宠模式
    expect(resolveStartupWindows(true, {})).toEqual({ main: true, mate: false })
    expect(resolveStartupWindows(true, { mate: { width: 380, height: 520, open: false } })).toEqual({
      main: true,
      mate: false,
    })
    // 3. 上次同时开着工作台主窗口与桌面模式：两者同时恢复
    expect(
      resolveStartupWindows(true, {
        window: { width: 1200, height: 780, open: true },
        mate: { width: 380, height: 520, open: true },
      }),
    ).toEqual({ main: true, mate: true })
    // 4. 上次关闭了主窗口、只保留桌面模式挂在桌面：只恢复桌面模式
    expect(
      resolveStartupWindows(true, {
        window: { width: 1200, height: 780, open: false },
        mate: { width: 380, height: 520, open: true },
      }),
    ).toEqual({ main: false, mate: true })
    // 5. 上次两个窗口都关进托盘后退出：兜底打开主窗口，避免双击启动毫无反应
    expect(
      resolveStartupWindows(true, {
        window: { width: 1200, height: 780, open: false },
        mate: { width: 380, height: 520, open: false },
      }),
    ).toEqual({ main: true, mate: false })
  })
})
