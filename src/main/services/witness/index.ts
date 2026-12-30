import { BrowserWindow } from 'electron'
import { IpcChannels } from '@shared/app/ipc-channels'
import { advanceSession } from '@shared/witness/session'
import { resolveRolePermissions, type PermissionsConfig } from '@shared/app/permissions'
import type { WitnessSessionState, WitnessStatus } from '@shared/witness/types'
import { getErrorMessage } from '@shared/app/errors'
import { onConfigWritten, readConfig } from '../config/store'
import { logBus } from '../infra/logBus'
import {
  getRuntimePoolSnapshot,
  onRuntimePoolChanged,
  setWitnessTodayProvider,
} from '../runtime/roleRuntimePool'
import { WitnessCapturer } from './capture'
import {
  buildWitnessTodayLine,
  digestClosedSession,
  replayPendingWitnessDigests,
} from './digest'
import { judgeSpoolBatch } from './judge'
import { persistJudgeResult } from './persist'
import {
  capSpoolFrames,
  deleteSpoolFrames,
  listSpoolFrames,
  pruneOldSpoolFrames,
} from './spool'

const MAX_CONSECUTIVE_JUDGE_FAILURES = 3
const MAX_BATCH_FRAMES = 24
const STARTUP_SPOOL_MAX_AGE_MS = 24 * 3600_000
const MAX_SPOOL_SECONDS = 2 * 3600

let initialized = false
let capturer: WitnessCapturer | null = null
let judgeTimer: ReturnType<typeof setInterval> | null = null
let judgeIntervalMs = 0
let judging = false
let pausedByErrors = false
let consecutiveFailures = 0
let sessionState: WitnessSessionState | null = null
let lastEnabledFlag = false
let lastLlmKey = ''
let lastBroadcastJson = ''
let unsubConfig: (() => void) | null = null
let unsubPool: (() => void) | null = null
let startupReplayed = false

function broadcastStatus(status: WitnessStatus): void {
  const json = JSON.stringify(status)
  if (json === lastBroadcastJson) return
  lastBroadcastJson = json
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IpcChannels.witness.changed, status)
      }
    }
  } catch {
    // 非 Electron 测试环境跳过窗口广播
  }
}

function hasAnyWitnessConfigured(permissions: PermissionsConfig | undefined): boolean {
  if (!permissions) return false
  if (permissions.defaults.witness) return true
  return Object.values(permissions.byRole).some((entry) => entry?.witness === true)
}

export function getEligibleWitnessRoleIds(): string[] {
  const cfg = readConfig()
  const running = getRuntimePoolSnapshot().runningRoleIds
  return running.filter((id) => resolveRolePermissions(cfg.permissions, id).witness)
}

export function getWitnessStatus(): WitnessStatus {
  const cfg = readConfig()
  const anyConfigured = hasAnyWitnessConfigured(cfg.permissions)
  if (!anyConfigured) {
    return { active: false, enabled: false, reason: 'disabled' }
  }
  if (cfg.witness.paused) {
    return { active: false, enabled: true, reason: 'paused-user' }
  }
  if (pausedByErrors) {
    return { active: false, enabled: true, reason: 'paused-errors' }
  }
  if (cfg.llm.multimodal === false) {
    return { active: false, enabled: true, reason: 'no-vision-model' }
  }
  if (getEligibleWitnessRoleIds().length === 0) {
    return { active: false, enabled: true, reason: 'no-running-role' }
  }
  return {
    active: true,
    enabled: true,
    ...(sessionState
      ? { currentActivity: sessionState.activity, startedAt: sessionState.startTs }
      : {}),
  }
}

export function getWitnessTodayLine(roleId: string): string | undefined {
  if (!resolveRolePermissions(readConfig().permissions, roleId).witness) return undefined
  return buildWitnessTodayLine(roleId, sessionState)
}

async function runJudgeBatchOnce(): Promise<boolean> {
  if (judging) return false
  const status = getWitnessStatus()
  if (!status.active) return false

  const cfg = readConfig()
  const eligibleRoleIds = getEligibleWitnessRoleIds()
  if (eligibleRoleIds.length === 0) return false

  const pending = listSpoolFrames()
  if (pending.length === 0) {
    // 无新画面也要检查当前活动是否已超过 sessionGapMin
    if (sessionState) {
      const gapMs = cfg.witness.sessionGapMin * 60_000
      const now = Date.now()
      if (now - sessionState.lastPresentTs >= gapMs) {
        const closed = {
          activity: sessionState.activity,
          startTs: sessionState.startTs,
          endTs: sessionState.lastPresentTs,
          summaries: [...sessionState.summaries],
        }
        sessionState = null
        broadcastStatus(getWitnessStatus())
        await digestClosedSession(eligibleRoleIds, closed)
      }
    }
    return false
  }

  const maxBatch = Math.min(
    MAX_BATCH_FRAMES,
    Math.max(1, Math.ceil(cfg.witness.judgeIntervalSec / Math.max(3, cfg.witness.captureIntervalSec))),
  )
  const batch = pending.slice(0, maxBatch)

  judging = true
  try {
    const result = await judgeSpoolBatch(batch, sessionState?.summaries ?? [])
    consecutiveFailures = 0

    const activeEligibleNow = getEligibleWitnessRoleIds()
    if (readConfig().witness.paused || activeEligibleNow.length === 0) {
      deleteSpoolFrames(batch)
      broadcastStatus(getWitnessStatus())
      return false
    }
    persistJudgeResult(activeEligibleNow, batch, result)
    deleteSpoolFrames(batch)

    const batchEndTs = batch[batch.length - 1]!.ts
    const gapMs = cfg.witness.sessionGapMin * 60_000
    const advanced = advanceSession(sessionState, result, batchEndTs, gapMs)
    sessionState = advanced.state
    broadcastStatus(getWitnessStatus())

    if (advanced.closed) {
      const stillEligible = getEligibleWitnessRoleIds()
      if (!readConfig().witness.paused && stillEligible.length > 0) {
        await digestClosedSession(stillEligible, advanced.closed)
      }
    }
    return pending.length > batch.length
  } catch (err) {
    consecutiveFailures += 1
    const maxFrames = Math.max(
      10,
      Math.ceil(MAX_SPOOL_SECONDS / Math.max(3, cfg.witness.captureIntervalSec)),
    )
    capSpoolFrames(maxFrames)
    logBus.warn(
      'witness',
      `批量判断失败 (${consecutiveFailures}/${MAX_CONSECUTIVE_JUDGE_FAILURES}): ${getErrorMessage(err)}`,
    )
    if (consecutiveFailures >= MAX_CONSECUTIVE_JUDGE_FAILURES) {
      pausedByErrors = true
      logBus.warn('witness', '连续判断失败 3 次，已自动暂停陪伴见证（临时画面已保留）')
      stopLoops()
      broadcastStatus(getWitnessStatus())
    }
    return false
  } finally {
    judging = false
  }
}

async function drainStartupBacklog(): Promise<void> {
  if (startupReplayed) return
  startupReplayed = true
  pruneOldSpoolFrames(STARTUP_SPOOL_MAX_AGE_MS)
  const cfg = readConfig()
  const eligibleRoleIds = getEligibleWitnessRoleIds()
  if (eligibleRoleIds.length > 0) {
    await replayPendingWitnessDigests(eligibleRoleIds, cfg.witness.sessionGapMin * 60_000)
  }
  let guard = 0
  while (guard < 20 && getWitnessStatus().active) {
    guard += 1
    const hasMore = await runJudgeBatchOnce()
    if (!hasMore) break
  }
}

function stopLoops(): void {
  if (judgeTimer) {
    clearInterval(judgeTimer)
    judgeTimer = null
  }
  judgeIntervalMs = 0
  if (capturer) {
    void capturer.stop()
  }
}

export function evaluateWitnessState(): WitnessStatus {
  const cfg = readConfig()
  const effectiveEnabled = hasAnyWitnessConfigured(cfg.permissions) && !cfg.witness.paused
  const llmKey = `${cfg.llm.baseURL}|${cfg.llm.modelName}|${cfg.llm.multimodal}`
  if (effectiveEnabled !== lastEnabledFlag || llmKey !== lastLlmKey) {
    lastEnabledFlag = effectiveEnabled
    lastLlmKey = llmKey
    if (pausedByErrors && effectiveEnabled) {
      pausedByErrors = false
      consecutiveFailures = 0
    }
  }

  const status = getWitnessStatus()
  if (!status.active) {
    stopLoops()
    broadcastStatus(status)
    return status
  }

  if (!capturer) {
    capturer = new WitnessCapturer(() => readConfig().witness)
  }
  capturer.start()

  const nextJudgeMs = Math.max(60, cfg.witness.judgeIntervalSec) * 1000
  if (!judgeTimer || judgeIntervalMs !== nextJudgeMs) {
    if (judgeTimer) clearInterval(judgeTimer)
    judgeIntervalMs = nextJudgeMs
    judgeTimer = setInterval(() => {
      void runJudgeBatchOnce()
    }, nextJudgeMs)
  }

  broadcastStatus(status)
  if (!startupReplayed) {
    void drainStartupBacklog()
  }
  return status
}

export function initWitnessService(): void {
  if (initialized) return
  initialized = true
  const cfg = readConfig()
  lastEnabledFlag = hasAnyWitnessConfigured(cfg.permissions) && !cfg.witness.paused
  lastLlmKey = `${cfg.llm.baseURL}|${cfg.llm.modelName}|${cfg.llm.multimodal}`
  pruneOldSpoolFrames(STARTUP_SPOOL_MAX_AGE_MS)
  setWitnessTodayProvider((roleId) => getWitnessTodayLine(roleId))

  unsubConfig = onConfigWritten(() => {
    evaluateWitnessState()
  })
  unsubPool = onRuntimePoolChanged(() => {
    evaluateWitnessState()
  })
  evaluateWitnessState()
}

export function shutdownWitnessService(): void {
  initialized = false
  unsubConfig?.()
  unsubConfig = null
  unsubPool?.()
  unsubPool = null
  setWitnessTodayProvider(null)
  stopLoops()
  sessionState = null
  lastBroadcastJson = ''
  startupReplayed = false
}
