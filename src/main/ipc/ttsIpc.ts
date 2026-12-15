import { ipcMain } from 'electron'
import { z } from 'zod'
import { IpcChannels } from '@shared/app/ipc-channels'
import { roleIdSchema } from '@shared/app/schemas'
import { resolveRoleVoiceUrl, writeRoleVoiceFile } from '../services/infra/media'
import { memoryDbReady, updateMessageVoice } from '../services/memory/db'
import { broadcastSessionEvent } from '../services/runtime/roleSession'
import { speak, cancelSpeech, pingTTS, resetTTSState, warmupTTS } from '../services/tts/client'
import type { TTSSpeakRequest, TTSSpeakResponse } from '../services/tts/client'
import { startTTSServer, stopTTSServer, getTTSServerStatus, getTTSServerLog } from '../services/tts/server'
import type { TTSServerStatus } from '../services/tts/server'
import { handleValidated } from './validated'
import { wrap } from './wrap'

const saveVoicePayloadSchema = z.object({
  roleId: roleIdSchema,
  dbId: z.number().int().positive().optional(),
  clientId: z.string().min(1).max(128).optional(),
  audio: z.instanceof(Uint8Array),
  ext: z.enum(['ogg', 'wav']).optional(),
  durationMs: z.number().int().nonnegative().optional(),
})

export function registerTtsIpc(): void {
  ipcMain.handle(IpcChannels.tts.speak, (_, request: TTSSpeakRequest) =>
    wrap<TTSSpeakResponse>(() => speak(request)),
  )

  handleValidated(IpcChannels.tts.saveVoice, [saveVoicePayloadSchema], async (payload) => {
    if (payload.audio.byteLength === 0 || payload.audio.byteLength > 32 * 1024 * 1024) {
      throw new Error('语音数据大小超出允许范围')
    }
    await memoryDbReady()
    const ext = payload.ext ?? 'ogg'
    const voiceRelPath = writeRoleVoiceFile(payload.roleId, payload.audio, ext)
    if (typeof payload.dbId === 'number' || payload.clientId) {
      updateMessageVoice(
        payload.roleId,
        { dbId: payload.dbId, clientId: payload.clientId },
        voiceRelPath,
        payload.durationMs,
      )
    }
    const voiceUrl = resolveRoleVoiceUrl(payload.roleId, voiceRelPath) ?? ''
    if (voiceUrl) {
      broadcastSessionEvent({
        type: 'voice_saved',
        roleId: payload.roleId,
        ...(typeof payload.dbId === 'number' ? { dbId: payload.dbId } : {}),
        ...(payload.clientId ? { clientId: payload.clientId } : {}),
        voiceUrl,
        voiceRelPath,
        ...(typeof payload.durationMs === 'number' ? { voiceDurationMs: payload.durationMs } : {}),
      })
    }
    return {
      voiceUrl,
      voiceRelPath,
      ...(typeof payload.durationMs === 'number' ? { voiceDurationMs: payload.durationMs } : {}),
    }
  })

  ipcMain.handle(IpcChannels.tts.cancel, () => wrap(() => cancelSpeech()))
  ipcMain.handle(IpcChannels.tts.ping, () =>
    wrap<{ ok: boolean; message?: string }>(() => pingTTS()),
  )
  ipcMain.handle(IpcChannels.tts.reset, () =>
    wrap(() => {
      resetTTSState()
      return true
    }),
  )
  ipcMain.handle(IpcChannels.tts.serverStart, () =>
    wrap<TTSServerStatus>(async () => {
      const status = await startTTSServer()
      if (status.running) void warmupTTS()
      return status
    }),
  )
  ipcMain.handle(IpcChannels.tts.serverStop, () =>
    wrap<TTSServerStatus>(() => stopTTSServer()),
  )
  ipcMain.handle(IpcChannels.tts.serverStatus, () =>
    wrap<TTSServerStatus>(() => getTTSServerStatus()),
  )
  ipcMain.handle(IpcChannels.tts.serverLog, () =>
    wrap<string>(() => getTTSServerLog()),
  )
}
