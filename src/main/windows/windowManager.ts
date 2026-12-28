import { BrowserWindow, Menu, screen, shell, Tray, type BrowserWindowConstructorOptions } from 'electron'
import { is } from '@electron-toolkit/utils'
import { join } from 'node:path'
import { IpcChannels } from '@shared/app/ipc-channels'
import type { MateStatePayload } from '@shared/ui/mate'
import type { MateState, SavedRect, WindowState } from '@shared/ui/uiState'
import { getUIState, setUIState } from '../services/config/uiState'

function intersectsDisplay(rect: SavedRect): boolean {
  if (rect.x === undefined || rect.y === undefined) return false
  return screen.getAllDisplays().some(({ workArea }) => {
    const overlapX =
      Math.min(rect.x! + rect.width, workArea.x + workArea.width) - Math.max(rect.x!, workArea.x)
    const overlapY =
      Math.min(rect.y! + rect.height, workArea.y + workArea.height) - Math.max(rect.y!, workArea.y)
    return overlapX >= 80 && overlapY >= 80
  })
}

function mainWindowBounds(saved?: WindowState): BrowserWindowConstructorOptions {
  if (!saved) return { width: 1200, height: 780 }
  const width = Number.isFinite(saved.width) ? Math.max(960, Math.min(saved.width, 10000)) : 1200
  const height = Number.isFinite(saved.height) ? Math.max(640, Math.min(saved.height, 10000)) : 780
  if (intersectsDisplay({ ...saved, width, height })) {
    return { x: saved.x, y: saved.y, width, height }
  }
  return { width, height }
}

const STAGE_BASE_WIDTH = 380
const STAGE_DRAWER_WIDTH = 340
const STAGE_BASE_HEIGHT = 520
const STAGE_MIN_WIDTH = 220
const STAGE_MAX_WIDTH = 760
const STAGE_MIN_HEIGHT = 300
const STAGE_MAX_HEIGHT = 1200
const STAGE_ASPECT_RATIO = STAGE_BASE_WIDTH / STAGE_BASE_HEIGHT

function snapEven(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2)
}

function mateWindowBounds(saved?: MateState): BrowserWindowConstructorOptions {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  const fallback = {
    width: STAGE_BASE_WIDTH,
    height: STAGE_BASE_HEIGHT,
    x: width - STAGE_BASE_WIDTH - 24,
    y: height - STAGE_BASE_HEIGHT - 24,
  }
  if (!saved || !intersectsDisplay(saved)) return fallback
  return {
    x: saved.x,
    y: saved.y,
    width: Number.isFinite(saved.width)
      ? snapEven(Math.max(STAGE_MIN_WIDTH, Math.min(saved.width, STAGE_MAX_WIDTH)))
      : STAGE_BASE_WIDTH,
    height: Number.isFinite(saved.height)
      ? snapEven(Math.max(STAGE_MIN_HEIGHT, Math.min(saved.height, STAGE_MAX_HEIGHT)))
      : STAGE_BASE_HEIGHT,
  }
}

function debounce(fn: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  return () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      fn()
    }, ms)
  }
}

const windowIcon = is.dev
  ? join(process.cwd(), 'public/Logo/icon.png')
  : join(process.resourcesPath, 'icon.png')

interface WindowDeps {
  preloadPath: string
  rendererDevServerUrl?: string
  rendererHtmlPath: string
  isQuitting: () => boolean
}

export class WindowManager {
  private main: BrowserWindow | null = null
  private mate: BrowserWindow | null = null
  private tray: Tray | null = null
  private trayOnQuit: (() => void) | null = null
  private mateDragCursor: { x: number; y: number } | null = null
  private mateDragBounds: { x: number; y: number; width: number; height: number } | null = null
  private mateDrawerOpen = false
  private mateLocked = false
  private mateCollapsedWidth = STAGE_BASE_WIDTH
  private excludeSelf = true

  constructor(private readonly deps: WindowDeps) {}

  setSelfExclusion(enabled: boolean): void {
    // 只排除相伴窗口；主窗口需要能被截图查看
    this.excludeSelf = enabled
    if (this.mate && !this.mate.isDestroyed()) this.mate.setContentProtection?.(enabled)
  }

  private trackMainBounds(window: BrowserWindow): () => void {
    const saveBounds = (): void => {
      if (window.isDestroyed() || window.isMinimized()) return
      try {
        const maximized = window.isMaximized()
        const bounds = maximized ? window.getNormalBounds() : window.getBounds()
        setUIState({ window: { ...bounds, maximized } })
      } catch {
        // 窗口销毁或持久化失败不影响关闭流程
      }
    }
    const saveBoundsSoon = debounce(saveBounds, 300)
    window.on('resize', saveBoundsSoon)
    window.on('move', saveBoundsSoon)
    window.on('maximize', saveBounds)
    window.on('unmaximize', saveBounds)
    return saveBounds
  }

  createMainWindow(): BrowserWindow {
    if (this.main && !this.main.isDestroyed()) {
      if (this.main.isMinimized()) this.main.restore()
      this.main.show()
      this.main.focus()
      setUIState({ window: { open: true } })
      return this.main
    }

    const initialBounds = mainWindowBounds(getUIState().window)
    this.main = new BrowserWindow({
      ...initialBounds,
      minWidth: 960,
      minHeight: 640,
      show: false,
      frame: false,
      autoHideMenuBar: true,
      backgroundColor: '#000000',
      icon: windowIcon,
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    setUIState({
      window: {
        x: initialBounds.x,
        y: initialBounds.y,
        width: initialBounds.width ?? 1200,
        height: initialBounds.height ?? 780,
        open: true,
      },
    })

    this.main.on('ready-to-show', () => {
      if (getUIState().window?.maximized) this.main?.maximize()
      this.main?.show()
    })
    const saveBounds = this.trackMainBounds(this.main)
    this.main.on('close', (event) => {
      saveBounds()
      if (this.deps.isQuitting()) return
      event.preventDefault()
      this.main?.hide()
      setUIState({ window: { open: false } })
    })
    this.main.webContents.setWindowOpenHandler((details) => {
      void shell.openExternal(details.url)
      return { action: 'deny' }
    })
    this.main.on('closed', () => {
      this.main = null
    })

    this.loadRoute(this.main, '')
    return this.main
  }

  private refreshTrayMenu(): void {
    if (!this.tray || !this.trayOnQuit) return
    const onQuit = this.trayOnQuit
    this.tray.setContextMenu(Menu.buildFromTemplate([
      { label: '打开桌面模式', click: () => this.openMateWindow() },
      {
        label: this.mateLocked ? '解锁桌面模式' : '锁定桌面模式',
        click: () => this.setMateLocked(!this.mateLocked),
      },
      { label: '打开工作台', click: () => this.createMainWindow() },
      { type: 'separator' },
      { label: '退出', click: onQuit }
    ]))
  }

  createTray(onQuit: () => void): Tray {
    const tray = new Tray(windowIcon)
    this.tray = tray
    this.trayOnQuit = onQuit
    this.mateLocked = Boolean(getUIState().mate?.locked)
    tray.setToolTip('OpenGal')
    this.refreshTrayMenu()
    tray.on('click', () => this.createMainWindow())
    return tray
  }

  getMateLocked(): boolean {
    return this.mateLocked
  }

  setMateLocked(locked: boolean): { locked: boolean } {
    this.mateLocked = locked
    if (locked) {
      this.mateDragCursor = null
      this.mateDragBounds = null
    }
    setUIState({ mate: { locked } })
    if (this.mate && !this.mate.isDestroyed()) {
      this.mate.setResizable?.(!locked)
      if (locked && !this.mateDrawerOpen) {
        this.mate.setIgnoreMouseEvents?.(true, { forward: true })
      } else if (!locked) {
        this.mate.setIgnoreMouseEvents?.(false)
      }
    }
    this.refreshTrayMenu()
    this.broadcastMateStatus(this.isMateOpen())
    return { locked: this.mateLocked }
  }

  setMateIgnoreMouse(ignore: boolean): void {
    if (!this.mate || this.mate.isDestroyed()) return
    if (ignore && !this.mateDrawerOpen) {
      this.mate.setIgnoreMouseEvents(true, { forward: true })
    } else {
      this.mate.setIgnoreMouseEvents(false)
    }
  }

  /** 滚轮按比例缩放桌宠窗口，锚定在立绘底部居中并对齐偶数 DIP，避免高分屏漂移与裁切 */
  resizeMateByWheel(deltaY: number): { width: number; height: number; scale: number } | null {
    if (!this.mate || this.mate.isDestroyed() || this.mateLocked) return null
    if (!Number.isFinite(deltaY) || deltaY === 0) return null

    const bounds = this.mate.getBounds()
    const drawerWidth = this.mateDrawerOpen ? STAGE_DRAWER_WIDTH : 0
    const currentStageWidth = Math.max(STAGE_MIN_WIDTH, bounds.width - drawerWidth)
    const display = screen.getDisplayNearestPoint({
      x: bounds.x + Math.round(bounds.width / 2),
      y: bounds.y + Math.round(bounds.height / 2),
    }).workArea

    const factor = deltaY > 0 ? 0.93 : 1.07
    const maxStageWidth = Math.min(
      STAGE_MAX_WIDTH,
      Math.max(STAGE_MIN_WIDTH, display.width - drawerWidth - 24),
      Math.floor((display.height - 24) * STAGE_ASPECT_RATIO),
    )
    const nextStageWidth = snapEven(
      Math.max(STAGE_MIN_WIDTH, Math.min(maxStageWidth, currentStageWidth * factor)),
    )
    const nextHeight = snapEven(
      Math.max(
        STAGE_MIN_HEIGHT,
        Math.min(display.height - 24, nextStageWidth / STAGE_ASPECT_RATIO),
      ),
    )
    const nextTotalWidth = snapEven(nextStageWidth + drawerWidth)

    // 锚定在立绘底部中心，人物脚底贴在原位放大缩小，不乱跳
    const stageCenterX = bounds.x + drawerWidth + currentStageWidth / 2
    const stageBottomY = bounds.y + bounds.height
    let nextX = Math.round(stageCenterX - drawerWidth - nextStageWidth / 2)
    let nextY = Math.round(stageBottomY - nextHeight)

    nextX = Math.max(display.x, Math.min(display.x + display.width - nextTotalWidth, nextX))
    nextY = Math.max(display.y, Math.min(display.y + display.height - nextHeight, nextY))

    this.mateCollapsedWidth = nextStageWidth
    this.mate.setBounds({
      x: nextX,
      y: nextY,
      width: nextTotalWidth,
      height: nextHeight,
    })
    if (!this.mateDrawerOpen) {
      setUIState({
        mate: { x: nextX, y: nextY, width: nextStageWidth, height: nextHeight, open: true, locked: this.mateLocked },
      })
    }
    return {
      width: nextStageWidth,
      height: nextHeight,
      scale: Number((nextStageWidth / STAGE_BASE_WIDTH).toFixed(2)),
    }
  }

  /** 侧滑对话抽屉横向拓宽窗口，保持角色原本屏幕坐标不动，绝不纵向挤压或遮挡人物 */
  setMateDrawerOpen(open: boolean): { open: boolean } {
    if (!this.mate || this.mate.isDestroyed()) {
      this.mateDrawerOpen = open
      return { open }
    }
    if (this.mateDrawerOpen === open) return { open }

    const bounds = this.mate.getBounds()
    if (open) {
      this.mateCollapsedWidth = bounds.width
      const expandedWidth = bounds.width + STAGE_DRAWER_WIDTH
      const display = screen.getDisplayNearestPoint({ x: bounds.x, y: bounds.y }).workArea
      const shiftLeft = bounds.x + expandedWidth > display.x + display.width
      const nextX = shiftLeft ? Math.max(display.x, bounds.x - STAGE_DRAWER_WIDTH) : bounds.x
      this.mateDrawerOpen = true
      this.mate.setIgnoreMouseEvents(false)
      this.mate.setBounds({ ...bounds, x: nextX, width: expandedWidth })
    } else {
      const targetWidth = snapEven(Math.max(STAGE_MIN_WIDTH, this.mateCollapsedWidth))
      const delta = bounds.width - targetWidth
      const display = screen.getDisplayNearestPoint({ x: bounds.x, y: bounds.y }).workArea
      const wasShiftedLeft = bounds.x + bounds.width >= display.x + display.width - 48
      const nextX = wasShiftedLeft ? bounds.x + Math.max(0, delta) : bounds.x
      this.mateDrawerOpen = false
      this.mate.setBounds({ ...bounds, x: nextX, width: targetWidth })
      if (this.mateLocked) {
        this.mate.setIgnoreMouseEvents?.(true, { forward: true })
      }
    }
    return { open: this.mateDrawerOpen }
  }

  isMateOpen(): boolean {
    return Boolean(this.mate && !this.mate.isDestroyed())
  }

  private broadcastMateStatus(open: boolean): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IpcChannels.mate.status, { open, locked: this.mateLocked })
      }
    }
  }

  openMateWindow(): { success: true } {
    if (this.mate && !this.mate.isDestroyed()) {
      this.mate.focus()
      return { success: true }
    }

    const savedMate = getUIState().mate
    this.mateLocked = Boolean(savedMate?.locked)
    const initialBounds = mateWindowBounds(savedMate)
    this.mateCollapsedWidth = initialBounds.width ?? STAGE_BASE_WIDTH

    this.mate = new BrowserWindow({
      ...initialBounds,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      resizable: !this.mateLocked,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      icon: windowIcon,
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    this.mate.setAlwaysOnTop(true, 'screen-saver')
    this.mate.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    this.mate.setContentProtection?.(this.excludeSelf)
    if (this.mateLocked) {
      this.mate.setIgnoreMouseEvents?.(true, { forward: true })
    }
    setUIState({ mate: { open: true, locked: this.mateLocked } })
    this.refreshTrayMenu()
    this.broadcastMateStatus(true)
    const saveBounds = (): void => {
      if (!this.mate || this.mate.isDestroyed() || this.mateDrawerOpen || this.mateDragBounds) return
      try {
        const bounds = this.mate.getBounds()
        this.mateCollapsedWidth = bounds.width
        setUIState({ mate: { ...bounds, open: true, locked: this.mateLocked } })
      } catch {
        // 窗口销毁或持久化失败不影响关闭流程
      }
    }
    const saveBoundsSoon = debounce(saveBounds, 300)
    this.mate.on('resize', saveBoundsSoon)
    this.mate.on('move', saveBoundsSoon)
    this.loadRoute(this.mate, 'mate')
    this.mate.on('closed', () => {
      this.mateDrawerOpen = false
      this.mateDragCursor = null
      this.mateDragBounds = null
      if (!this.deps.isQuitting()) {
        setUIState({ mate: { open: false, locked: this.mateLocked } })
      }
      this.mate = null
      this.broadcastMateStatus(false)
    })
    return { success: true }
  }

  closeMateWindow(): { success: true } {
    if (this.mate && !this.mate.isDestroyed()) {
      this.mate.close()
    }
    this.mate = null
    setUIState({ mate: { open: false } })
    this.broadcastMateStatus(false)
    return { success: true }
  }

  closeAllForQuit(): void {
    if (this.mate && !this.mate.isDestroyed()) {
      this.mate.destroy()
      this.mate = null
    }
    if (this.main && !this.main.isDestroyed()) {
      this.main.destroy()
      this.main = null
    }
  }

  dragMateStart(): void {
    if (!this.mate || this.mate.isDestroyed() || this.mateLocked) return
    this.mateDragCursor = screen.getCursorScreenPoint()
    const current = this.mate.getBounds()
    this.mateDragBounds = {
      x: current.x,
      y: current.y,
      width: snapEven(current.width),
      height: snapEven(current.height),
    }
  }

  dragMateMove(): void {
    if (!this.mate || this.mate.isDestroyed() || this.mateLocked || !this.mateDragCursor || !this.mateDragBounds) {
      return
    }
    const now = screen.getCursorScreenPoint()
    // Windows 125%/150% DPI 下 setPosition 会逐帧累加 +1px 导致人物越拖越大；
    // 必须用 setBounds 显式锁死拖动起点宽高
    this.mate.setBounds({
      x: Math.round(this.mateDragBounds.x + now.x - this.mateDragCursor.x),
      y: Math.round(this.mateDragBounds.y + now.y - this.mateDragCursor.y),
      width: this.mateDragBounds.width,
      height: this.mateDragBounds.height,
    })
  }

  dragMateEnd(): void {
    this.mateDragCursor = null
    this.mateDragBounds = null
    if (!this.mate || this.mate.isDestroyed() || this.mateDrawerOpen) return
    try {
      const bounds = this.mate.getBounds()
      this.mateCollapsedWidth = bounds.width
      setUIState({ mate: { ...bounds, open: true, locked: this.mateLocked } })
    } catch {
      // ignore
    }
  }

  /** avatar 反向回主窗口（相伴窗口截图给主窗口），其余状态下发给相伴窗口。 */
  dispatchMateState(payload: MateStatePayload): void {
    const target = payload.type === 'avatar' ? this.main : this.mate
    if (target && !target.isDestroyed()) {
      target.webContents.send(IpcChannels.mate.update, payload)
    }
  }

  minimizeMain(): void {
    this.main?.minimize()
  }

  maximizeMain(): void {
    if (this.main?.isMaximized()) {
      this.main.unmaximize()
    } else {
      this.main?.maximize()
    }
  }

  closeMain(): void {
    this.main?.close()
  }

  isMainMaximized(): boolean {
    return this.main?.isMaximized() ?? false
  }

  private loadRoute(window: BrowserWindow, hash: string): void {
    if (is.dev && this.deps.rendererDevServerUrl) {
      void window.loadURL(`${this.deps.rendererDevServerUrl}#${hash}`)
    } else {
      void window.loadFile(this.deps.rendererHtmlPath, { hash })
    }
  }
}

export function createWindowManager(
  rendererHtmlRelative: string,
  isQuitting: () => boolean
): WindowManager {
  const preloadPath = join(__dirname, '../preload/index.js')
  const rendererHtmlPath = join(__dirname, rendererHtmlRelative)
  const rendererDevServerUrl = process.env.ELECTRON_RENDERER_URL
  return new WindowManager({
    preloadPath,
    rendererHtmlPath,
    rendererDevServerUrl,
    isQuitting
  })
}
