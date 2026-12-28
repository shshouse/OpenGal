import { app, type Tray } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import { resolveStartupWindows } from '@shared/ui/uiState'
import { createWindowManager, type WindowManager } from './windows/windowManager'
import { registerIpc } from './ipc/registerIpc'
import { getUIState } from './services/config/uiState'
import {
  registerModProtocolHandler,
  registerModProtocolSchemes
} from './services/infra/protocol'
import { registerTTSServerCleanup, stopTTSServer } from './services/tts/server'
import { getDataRoot, getModRoot, isDevRuntime } from './services/infra/paths'
import { flushMemoryDb } from './services/memory/db'
import { shutdownPlugins } from './services/extension/pluginRegistry'
import { logBus, initLogFile } from './services/infra/logBus'
import { initUpdater } from './services/infra/updater'
import { listOwnedRoleCards } from './services/role/cardLoader'
import { shutdownAllRoleMemoryExtractors } from './services/runtime/roleMemoryExtractor'
import { initRoleRuntimePool, shutdownRoleRuntimePool } from './services/runtime/roleRuntimePool'
import { shutdownWitnessService } from './services/witness'

registerModProtocolSchemes()
registerTTSServerCleanup()
// 打包态仍把 Chromium 的 userData 放在安装目录，保持便携；
// 小型配置/UI 状态由 getPreferenceRoot() 单独放到用户 AppData。
if (!isDevRuntime()) {
  const portableUserData = path.join(path.dirname(app.getPath('exe')), 'userdata')
  try {
    fs.mkdirSync(portableUserData, { recursive: true })
    fs.accessSync(portableUserData, fs.constants.W_OK)
    app.setPath('userData', portableUserData)
  } catch {
    // 目录不可写则保持默认 AppData
  }
}

if (process.env.OPENGAL_CDP_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.OPENGAL_CDP_PORT)
}

let windows: WindowManager
let tray: Tray | null = null
let quitting = false

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.opengal.desktop')
  initLogFile(path.join(getDataRoot(), 'logs'))
  registerModProtocolHandler()

  app.on('render-process-gone', (_event, _wc, details) => {
    logBus.error('app', `渲染进程崩溃: ${details.reason} (exitCode=${details.exitCode})`)
  })
  process.on('uncaughtException', (err) => {
    console.error('[fatal] 主进程未捕获异常:', err.stack ?? err.message)
    logBus.error('app', `主进程未捕获异常: ${err.stack ?? err.message}`)
    process.exit(1)
  })

  app.on('browser-window-created', (_event, window) => {
    optimizer.watchWindowShortcuts(window)
  })
  windows = createWindowManager('../renderer/index.html', () => quitting)
  tray = windows.createTray(() => app.quit())
  registerIpc(windows)
  initUpdater()
  logBus.info('app', 'OpenGal 主进程启动')
  logBus.info('app', `__dirname: ${__dirname}`)
  logBus.info('app', `mods 根目录: ${getModRoot()}`)
  logBus.info('app', `数据目录: ${getDataRoot()}`)

  void initRoleRuntimePool().then(() => {
    // 自动化模式必须用主窗口：相伴窗不起对话与记忆管线
    if (process.env.OPENGAL_AUTOMATION === '1') {
      windows.createMainWindow()
      return
    }
    const targets = resolveStartupWindows(listOwnedRoleCards().length > 0, getUIState())
    if (targets.main) windows.createMainWindow()
    if (targets.mate) windows.openMateWindow()
  })

  app.on('activate', () => {
    windows.createMainWindow()
  })
}).catch((err: Error) => {
  console.error('[fatal] 应用启动失败:', err.stack ?? err.message)
  app.exit(1)
})

app.on('window-all-closed', () => {
  if (quitting && process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  quitting = true
  tray?.destroy()
  tray = null
  shutdownAllRoleMemoryExtractors()
  shutdownWitnessService()
  shutdownRoleRuntimePool()
  shutdownPlugins()
  flushMemoryDb()
  windows?.closeAllForQuit()
  void stopTTSServer()
})
