import { normalizeWitnessConfig } from '@shared/app/config'
import {
  normalizePermissionsConfig,
  type PermissionsConfig,
} from '@shared/app/permissions'
import type { AppConfig, LLMConfig } from '@shared/types'

function didNewlyEnableAnyWitness(prev: PermissionsConfig, next: PermissionsConfig): boolean {
  if (!prev.defaults.witness && next.defaults.witness) return true
  for (const [roleId, entry] of Object.entries(next.byRole)) {
    if (entry?.witness === true && prev.byRole[roleId]?.witness !== true) {
      return true
    }
  }
  return false
}

function mergeLlmConfig(current: LLMConfig, patch?: Partial<LLMConfig>): LLMConfig {
  if (!patch) return { ...current }
  const merged: LLMConfig = { ...current, ...patch }
  if (
    patch.multimodalSource === 'auto' &&
    !patch.visionCheckedFor &&
    patch.multimodal === undefined
  ) {
    delete merged.multimodal
    delete merged.visionCheckedFor
  }
  return merged
}

export function mergeAppConfigPatch(current: AppConfig, patch: Partial<AppConfig>): AppConfig {
  const currentSubtitles = current.subtitles ?? {
    mode: 'translated' as const,
    targetLanguage: 'system',
  }

  let nextPermissions =
    patch.permissions !== undefined
      ? normalizePermissionsConfig(patch.permissions, {
          screenWatch: current.screen.watch,
          witnessEnabled: current.witness.enabled,
        })
      : current.permissions

  if (
    patch.permissions === undefined &&
    typeof patch.screen?.watch === 'boolean' &&
    patch.screen.watch !== current.screen.watch
  ) {
    nextPermissions = {
      ...nextPermissions,
      defaults: { ...nextPermissions.defaults, screenWatch: patch.screen.watch },
    }
  }

  if (
    patch.permissions === undefined &&
    typeof patch.witness?.enabled === 'boolean' &&
    patch.witness.enabled !== current.witness.enabled
  ) {
    nextPermissions = {
      ...nextPermissions,
      defaults: { ...nextPermissions.defaults, witness: patch.witness.enabled },
    }
  }

  const nextScreen = { ...current.screen, ...(patch.screen ?? {}) }
  if (patch.permissions !== undefined && patch.screen?.watch === undefined) {
    nextScreen.watch = nextPermissions.defaults.screenWatch
  }

  const anyWitnessAllowed =
    nextPermissions.defaults.witness ||
    Object.values(nextPermissions.byRole).some((entry) => entry?.witness === true)
  const rawNextWitness = normalizeWitnessConfig(
    patch.witness ? { ...current.witness, ...patch.witness } : current.witness,
  )
  if (patch.permissions !== undefined && patch.witness?.enabled === undefined) {
    rawNextWitness.enabled = anyWitnessAllowed
  }
  const newlyEnabledLegacy =
    patch.witness?.enabled === true && !current.witness.enabled
  if (
    (didNewlyEnableAnyWitness(current.permissions, nextPermissions) || newlyEnabledLegacy) &&
    patch.witness?.paused !== true
  ) {
    rawNextWitness.paused = false
  }

  return {
    ...current,
    ...patch,
    subtitles: { ...currentSubtitles, ...(patch.subtitles ?? {}) },
    llm: mergeLlmConfig(current.llm, patch.llm),
    tts: { ...current.tts, ...(patch.tts ?? {}) },
    asr: { ...current.asr, ...(patch.asr ?? {}) },
    memory: { ...current.memory, ...(patch.memory ?? {}) },
    tools: {
      ...current.tools,
      ...(patch.tools ?? {}),
      webSearch: { ...current.tools.webSearch, ...(patch.tools?.webSearch ?? {}) },
      fileSearchDirs: patch.tools?.fileSearchDirs ?? current.tools.fileSearchDirs,
    },
    gameMode: { ...current.gameMode, ...(patch.gameMode ?? {}) },
    startup: { ...current.startup, ...(patch.startup ?? {}) },
    screen: nextScreen,
    witness: rawNextWitness,
    permissions: nextPermissions,
    model: patch.model === undefined ? current.model : patch.model,
  }
}
