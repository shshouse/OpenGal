import { ipcMain } from 'electron'
import { IpcChannels } from '@shared/app/ipc-channels'
import { roleIdSchema } from '@shared/app/schemas'
import { listWitnessDisplays } from '../services/perception/screenWatch'
import { getWitnessStatus } from '../services/witness'
import {
  clearWitnessFramesForRole,
  listAllWitnessFramesUsage,
} from '../services/witness/persist'
import { handleValidated } from './validated'
import { wrap } from './wrap'

export function registerWitnessIpc(): void {
  ipcMain.handle(IpcChannels.witness.listDisplays, () => wrap(() => listWitnessDisplays()))
  ipcMain.handle(IpcChannels.witness.status, () => wrap(() => getWitnessStatus()))
  ipcMain.handle(IpcChannels.witness.framesUsage, () => wrap(() => listAllWitnessFramesUsage()))
  handleValidated(IpcChannels.witness.clearFrames, [roleIdSchema], (roleId) =>
    clearWitnessFramesForRole(roleId),
  )
}
