import { ipcMain, BrowserWindow, type WebContents } from 'electron'
import { IpcChannels } from '@shared/app/ipc-channels'
import { getEngine } from '../services/asr/factory'
import { wrap } from './wrap'

let ownerSenderId: number | null = null
const activeSubscribers = new Set<number>()

function broadcastAsrEvent(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && activeSubscribers.has(win.webContents.id)) {
      win.webContents.send(channel, ...args)
    }
  }
}

function sendAsrEventToOwner(channel: string, ...args: unknown[]): void {
  const targetId = ownerSenderId ?? (activeSubscribers.values().next().value as number | undefined)
  if (targetId === undefined) return
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && win.webContents.id === targetId) {
      win.webContents.send(channel, ...args)
      return
    }
  }
}

function releaseSubscriber(sender: WebContents): void {
  const id = sender.id
  activeSubscribers.delete(id)
  if (ownerSenderId === id) {
    const nextOwner = activeSubscribers.values().next().value as number | undefined
    ownerSenderId = nextOwner ?? null
  }
  if (activeSubscribers.size === 0) {
    ownerSenderId = null
    getEngine().setResultCallback(null)
    getEngine().setSpeechStartCallback(null)
    getEngine().stop()
  }
}

export function registerAsrIpc(): void {
  ipcMain.handle(IpcChannels.asr.start, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const sender = win?.webContents
    if (!sender) return { success: false, error: 'No window' }

    const isFirstSubscriber = activeSubscribers.size === 0
    activeSubscribers.add(sender.id)
    if (ownerSenderId === null) {
      ownerSenderId = sender.id
    }
    sender.once('destroyed', () => releaseSubscriber(sender))

    getEngine().setSpeechStartCallback(() => {
      broadcastAsrEvent(IpcChannels.asr.speechStart)
    })
    getEngine().setResultCallback((text, partial) => {
      if (partial) {
        broadcastAsrEvent(IpcChannels.asr.partial, text)
      } else {
        // 最终识别结果只投递给主采集窗口，避免多窗口同开时各自重复触发 session.send 互相中断
        sendAsrEventToOwner(IpcChannels.asr.final, text)
      }
    })

    if (!isFirstSubscriber && getEngine().isRunning()) {
      return { success: true }
    }
    return wrap(() => getEngine().start())
  })

  ipcMain.handle(IpcChannels.asr.stop, (event) => {
    releaseSubscriber(event.sender)
    return { success: true }
  })

  ipcMain.on(IpcChannels.asr.feed, (event, buffer: ArrayBuffer) => {
    // 多窗口同开麦克风时仅接受主采集窗口的音频帧，杜绝双路 PCM 混流导致识别报废
    if (ownerSenderId !== null && event.sender.id !== ownerSenderId) return
    getEngine().feed(Buffer.from(buffer))
  })

  ipcMain.handle(IpcChannels.asr.status, () => {
    return { success: true, data: { running: getEngine().isRunning() } }
  })
}
