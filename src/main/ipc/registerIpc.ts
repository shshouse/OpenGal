import { readConfig } from '../services/config/store'
import { getBackupRoot, getDataRoot } from '../services/infra/paths'
import { startEnvMonitor } from '../services/perception/envContext'
import { syncScreenWatchWithPermissions } from '../services/runtime/roleRuntimePool'
import { setMemoryDbLogger } from '../services/memory/db'
import { logBus } from '../services/infra/logBus'
import { initTools } from '../services/tools'
import { initPlugins } from '../services/extension/pluginRegistry'
import { initMemoryStore } from '../services/memory'
import { registerRoleActBridge } from '../services/role/actBridge'
import { startAutomationServer } from '../services/runtime/automationServer'
import type { WindowManager } from '../windows/windowManager'
import { registerConfigIpc } from './configIpc'
import { registerLlmIpc } from './llmIpc'
import { registerMemoryIpc } from './memoryIpc'
import { registerTtsIpc } from './ttsIpc'
import { registerAsrIpc } from './asrIpc'
import { registerSystemIpc } from './systemIpc'
import { registerLogsIpc } from './logsIpc'
import { registerUIStateIpc } from './uiStateIpc'
import { registerStorageIpc } from './storageIpc'
import { registerRuntimeAndWorkshopIpc } from './runtimeIpc'
import { registerWitnessIpc } from './witnessIpc'
import { initWitnessService } from '../services/witness'
import { runAndApplyVisionProbe, shouldAutoProbeVision } from '../services/llm/visionProbe'

export function registerIpc(windows: WindowManager): void {
  setMemoryDbLogger(logBus)
  initTools()
  initPlugins(getDataRoot())
  initMemoryStore(getDataRoot(), readConfig().memory, getBackupRoot())
  startEnvMonitor()
  windows.setSelfExclusion(readConfig().screen?.excludeSelf ?? true)
  syncScreenWatchWithPermissions()

  registerConfigIpc(windows)
  registerRuntimeAndWorkshopIpc()
  registerUIStateIpc()
  registerStorageIpc()
  registerLlmIpc()
  registerMemoryIpc()
  registerTtsIpc()
  registerAsrIpc()
  registerSystemIpc(windows)
  registerWitnessIpc()
  registerRoleActBridge()
  startAutomationServer(windows)
  registerLogsIpc()
  initWitnessService()
  const initialLlm = readConfig().llm
  if (shouldAutoProbeVision(initialLlm)) {
    void runAndApplyVisionProbe(initialLlm)
  }
}
