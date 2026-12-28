import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WindowManager } from '../../src/main/windows/windowManager'

interface CloseEventDouble {
  defaultPrevented: boolean
  preventDefault: () => void
}

interface WindowDouble {
  destroyed: boolean
  visible: boolean
  focused: boolean
  minimized: boolean
  contentProtected: boolean | null
  lastCloseEvent: CloseEventDouble | null
  close: () => void
}

interface TrayDouble {
  click: () => void
  contextMenu: { template: Array<{ label?: string; click?: () => void }> } | null
}

const state = vi.hoisted(() => ({
  windows: [] as WindowDouble[],
  trays: [] as TrayDouble[],
  trayIconPaths: [] as string[],
  cursor: { x: 100, y: 100 },
  uiState: {} as Record<string, unknown>,
}))

vi.mock('electron', () => {
  class BrowserWindow {
    static instances: BrowserWindow[] = []
    static getAllWindows(): BrowserWindow[] { return BrowserWindow.instances }
    destroyed = false
    visible = false
    focused = false
    minimized = false
    maximized = false
    resizable = true
    ignoreMouse: { ignore: boolean; forward?: boolean } | null = null
    setPositionCalls = 0
    setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }> = []
    contentProtected: boolean | null = null
    lastCloseEvent: CloseEventDouble | null = null
    private handlers = new Map<string, Array<(event: CloseEventDouble) => void>>()
    webContents = { setWindowOpenHandler: () => {}, send: () => {} }
    private bounds = { x: 0, y: 0, width: 1200, height: 780 }

    constructor(opts?: { x?: number; y?: number; width?: number; height?: number; resizable?: boolean }) {
      if (opts) {
        this.bounds = {
          x: opts.x ?? 0,
          y: opts.y ?? 0,
          width: opts.width ?? 1200,
          height: opts.height ?? 780,
        }
        if (typeof opts.resizable === 'boolean') this.resizable = opts.resizable
      }
      BrowserWindow.instances.push(this)
      state.windows.push(this)
    }

    on(event: string, listener: (event: CloseEventDouble) => void): this {
      const listeners = this.handlers.get(event) ?? []
      listeners.push(listener)
      this.handlers.set(event, listeners)
      return this
    }

    emit(event: string, payload: CloseEventDouble): void {
      for (const listener of this.handlers.get(event) ?? []) listener(payload)
    }

    close(): void {
      const event: CloseEventDouble = {
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true },
      }
      this.lastCloseEvent = event
      this.emit('close', event)
      if (!event.defaultPrevented) {
        this.destroyed = true
        this.emit('closed', event)
      }
    }

    destroy(): void {
      if (this.destroyed) return
      this.destroyed = true
      this.emit('closed', {
        defaultPrevented: false,
        preventDefault() {},
      })
    }

    show(): void { this.visible = true }
    hide(): void { this.visible = false }
    focus(): void { this.focused = true }
    restore(): void { this.minimized = false }
    minimize(): void { this.minimized = true }
    maximize(): void { this.maximized = true }
    unmaximize(): void { this.maximized = false }
    isMaximized(): boolean { return this.maximized }
    isMinimized(): boolean { return this.minimized }
    isDestroyed(): boolean { return this.destroyed }
    getBounds(): { x: number; y: number; width: number; height: number } { return { ...this.bounds } }
    getNormalBounds(): { x: number; y: number; width: number; height: number } { return { ...this.bounds } }
    getPosition(): [number, number] { return [this.bounds.x, this.bounds.y] }
    setPosition(x: number, y: number): void {
      this.setPositionCalls += 1
      this.bounds = { ...this.bounds, x, y }
    }
    setBounds(next: Partial<{ x: number; y: number; width: number; height: number }>): void {
      this.bounds = {
        x: next.x ?? this.bounds.x,
        y: next.y ?? this.bounds.y,
        width: next.width ?? this.bounds.width,
        height: next.height ?? this.bounds.height,
      }
      this.setBoundsCalls.push({ ...this.bounds })
    }
    setResizable(value: boolean): void { this.resizable = value }
    setAlwaysOnTop(): void {}
    setVisibleOnAllWorkspaces(): void {}
    setIgnoreMouseEvents(ignore: boolean, opts?: { forward?: boolean }): void {
      this.ignoreMouse = { ignore, forward: opts?.forward }
    }
    loadFile(): void {}
    loadURL(): void {}
    setContentProtection(enabled: boolean): void { this.contentProtected = enabled }
  }

  class Tray {
    static instances: Tray[] = []
    private listeners = new Map<string, Array<() => void>>()
    contextMenu: { template: Array<{ label?: string; click?: () => void }> } | null = null

    constructor(iconPath: string) {
      Tray.instances.push(this)
      state.trays.push(this)
      state.trayIconPaths.push(iconPath)
    }

    setToolTip(): void {}
    setContextMenu(menu: { template: Array<{ label?: string; click?: () => void }> }): void {
      this.contextMenu = menu
    }
    on(event: string, listener: () => void): this {
      const listeners = this.listeners.get(event) ?? []
      listeners.push(listener)
      this.listeners.set(event, listeners)
      return this
    }
    click(): void {
      for (const listener of this.listeners.get('click') ?? []) listener()
    }
  }

  return {
    BrowserWindow,
    Tray,
    Menu: { buildFromTemplate: (template: Array<{ label?: string; click?: () => void }>) => ({ template }) },
    screen: {
      getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }),
      getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }],
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
      getCursorScreenPoint: () => ({ ...state.cursor }),
    },
    shell: { openExternal: () => {} },
  }
})

vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))

vi.mock('../../src/main/services/config/uiState', () => ({
  getUIState: () => state.uiState,
  setUIState: (patch: Record<string, unknown>) => {
    if (patch.window && typeof patch.window === 'object') {
      state.uiState = {
        ...state.uiState,
        window: { ...((state.uiState.window as Record<string, unknown>) ?? {}), ...(patch.window as Record<string, unknown>) },
      }
    }
    if (patch.mate && typeof patch.mate === 'object') {
      state.uiState = {
        ...state.uiState,
        mate: { ...((state.uiState.mate as Record<string, unknown>) ?? {}), ...(patch.mate as Record<string, unknown>) },
      }
    }
    if (!patch.window && !patch.mate) {
      state.uiState = { ...state.uiState, ...patch }
    }
    return state.uiState
  },
}))

function setup(quitting = false) {
  let isQuitting = quitting
  const manager = new WindowManager({
    preloadPath: '/preload.js',
    rendererHtmlPath: '/index.html',
    isQuitting: () => isQuitting,
  })
  const window = manager.createMainWindow() as unknown as WindowDouble
  return {
    manager,
    window,
    setQuitting(value: boolean) { isQuitting = value },
  }
}

beforeEach(() => {
  state.windows.length = 0
  state.trays.length = 0
  state.trayIconPaths.length = 0
  state.cursor = { x: 100, y: 100 }
  state.uiState = {}
})

describe('main window tray lifecycle', () => {
  it('关闭主窗口只隐藏，再次打开复用同一窗口', () => {
    const { manager, window } = setup()
    manager.closeMain()

    expect(window.lastCloseEvent?.defaultPrevented).toBe(true)
    expect(window.destroyed).toBe(false)
    expect(window.visible).toBe(false)

    manager.createMainWindow()
    expect(state.windows).toHaveLength(1)
    expect(window.visible).toBe(true)
    expect(window.focused).toBe(true)
  })

  it('真正退出时允许主窗口销毁', () => {
    const { manager, window, setQuitting } = setup()
    setQuitting(true)
    manager.closeMain()

    expect(window.lastCloseEvent?.defaultPrevented).toBe(false)
    expect(window.destroyed).toBe(true)
  })

  it('恢复已最小化的主窗口', () => {
    const { manager, window } = setup()
    window.minimized = true
    manager.createMainWindow()

    expect(window.minimized).toBe(false)
    expect(window.visible).toBe(true)
  })

  it('主窗口不启用内容保护，截图可见', () => {
    const { manager, window } = setup()
    manager.setSelfExclusion(true)
    expect(window.contentProtected).toBeNull()

    manager.setSelfExclusion(false)
    expect(window.contentProtected).toBeNull()
  })

  it('托盘点击恢复窗口，退出菜单执行真实退出回调', () => {
    const { manager, window } = setup()
    let quitCalls = 0
    expect(typeof manager.createTray).toBe('function')
    const tray = manager.createTray(() => { quitCalls++ }) as unknown as TrayDouble
    expect(state.trayIconPaths).toEqual([join(process.cwd(), 'public/Logo/icon.png')])

    manager.closeMain()
    tray.click()
    expect(window.visible).toBe(true)

    tray.contextMenu?.template.at(-1)?.click?.()
    expect(quitCalls).toBe(1)
  })

  it('桌宠拖动使用 setBounds 锁定宽高防止 Windows 高分屏放大，滚轮可按比例缩放', () => {
    const { manager } = setup()
    manager.openMateWindow()
    const mateWin = state.windows[state.windows.length - 1] as unknown as {
      getBounds: () => { x: number; y: number; width: number; height: number }
      setPositionCalls: number
      setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
      resizable: boolean
      ignoreMouse: { ignore: boolean; forward?: boolean } | null
    }
    const before = mateWin.getBounds()

    state.cursor = { x: 300, y: 300 }
    manager.dragMateStart()
    state.cursor = { x: 360, y: 250 }
    manager.dragMateMove()
    manager.dragMateEnd()

    expect(mateWin.setPositionCalls).toBe(0)
    expect(mateWin.getBounds()).toEqual({
      x: before.x + 60,
      y: before.y - 50,
      width: before.width,
      height: before.height,
    })

    // 向上滚轮放大、向下滚轮缩小，且保持偶数 DIP 与底部锚定
    const beforeZoom = mateWin.getBounds()
    const grown = manager.resizeMateByWheel(-120)
    expect(grown).not.toBeNull()
    expect(grown!.width).toBeGreaterThan(beforeZoom.width)
    expect(grown!.height).toBeGreaterThan(beforeZoom.height)
    expect(grown!.width % 2).toBe(0)
    expect(grown!.height % 2).toBe(0)

    const shrunk = manager.resizeMateByWheel(120)
    expect(shrunk).not.toBeNull()
    expect(shrunk!.width).toBeLessThan(grown!.width)
  })

  it('桌宠锁定后禁止拖动与滚轮缩放、开启点击穿透，且托盘菜单同步切换解锁项', () => {
    const { manager } = setup()
    const tray = manager.createTray(() => {}) as unknown as TrayDouble & {
      contextMenu: { template: Array<{ label?: string; click?: () => void }> } | null
    }
    manager.openMateWindow()
    const mateWin = state.windows[state.windows.length - 1] as unknown as {
      getBounds: () => { x: number; y: number; width: number; height: number }
      resizable: boolean
      ignoreMouse: { ignore: boolean; forward?: boolean } | null
    }

    expect(manager.getMateLocked()).toBe(false)
    manager.setMateLocked(true)
    expect(manager.getMateLocked()).toBe(true)
    expect(mateWin.resizable).toBe(false)
    expect(mateWin.ignoreMouse).toEqual({ ignore: true, forward: true })
    expect(tray.contextMenu?.template.some((item) => item.label === '解锁桌面模式')).toBe(true)

    const frozen = mateWin.getBounds()
    state.cursor = { x: 400, y: 400 }
    manager.dragMateStart()
    state.cursor = { x: 520, y: 520 }
    manager.dragMateMove()
    expect(mateWin.getBounds()).toEqual(frozen)
    expect(manager.resizeMateByWheel(-120)).toBeNull()
    expect(mateWin.getBounds()).toEqual(frozen)

    // 通过托盘解锁恢复可拖动与可缩放
    const unlockItem = tray.contextMenu?.template.find((item) => item.label === '解锁桌面模式')
    unlockItem?.click?.()
    expect(manager.getMateLocked()).toBe(false)
    expect(mateWin.resizable).toBe(true)
    expect(manager.resizeMateByWheel(-120)).not.toBeNull()
  })

  it('持久化记录主窗口与桌面模式的开关状态，且应用退出销毁窗口时不冲掉退出前状态', () => {
    const { manager, setQuitting } = setup()
    expect((state.uiState.window as { open?: boolean })?.open).toBe(true)

    // 开启桌面模式，再把主窗口隐藏到托盘 -> 记录 window.open=false, mate.open=true
    manager.openMateWindow()
    expect((state.uiState.mate as { open?: boolean })?.open).toBe(true)
    manager.closeMain()
    expect((state.uiState.window as { open?: boolean })?.open).toBe(false)

    // 应用退出时 closeAllForQuit 销毁窗口，不能把 mate.open 覆盖成 false
    setQuitting(true)
    manager.closeAllForQuit()
    expect((state.uiState.mate as { open?: boolean })?.open).toBe(true)
    expect((state.uiState.window as { open?: boolean })?.open).toBe(false)
  })
})
