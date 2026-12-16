import { BrowserWindow, dialog } from 'electron'
import { IpcChannels } from '@shared/app/ipc-channels'
import {
  loadFacts,
  loadStories,
  getMemoryBlock,
  applyCandidates,
  manualAddFact,
  clearMemory,
  freezeFact,
  unfreezeFact,
  deleteFact,
  pendingFromArchive,
  advanceCursor,
  rebuildMemory,
  pruneOverflow,
} from '../services/memory'
import {
  memoryDbReady,
  listUnarchivedMessages,
  messageRowToChatMessage,
  saveChatMessages,
  replaceUnarchivedMessages,
  clearRoleMessages,
  updateMessageTranslation,
  archiveMessagesRange,
  latestMessageId,
  listSummaries,
  addSummary,
  commitCompression,
  memoryEvidence,
  listMemoryChanges,
} from '../services/memory/db'
import {
  roleIdSchema,
  chatMessageSchema,
  memoryApplyPayloadSchema,
  memoryEntitySchema,
  summarySchema,
} from '@shared/app/schemas'
import { externalizeRoleMessage } from '../services/infra/media'
import { replayPendingRoleMemories } from '../services/runtime/roleMemoryExtractor'
import { broadcastSessionEvent } from '../services/runtime/roleSession'
import { handleValidated, handleValidatedWithEvent } from './validated'
import { z } from 'zod'

const translationTargetSchema = z.object({
  dbId: z.number().int().positive().optional(),
  clientId: z.string().min(1).max(128).optional(),
})

export function registerMemoryIpc(): void {
  handleValidated(IpcChannels.chatHistory.load, [roleIdSchema], async (roleId) => {
    await memoryDbReady()
    return listUnarchivedMessages(roleId).map((row) => messageRowToChatMessage(roleId, row))
  })
  handleValidated(
    IpcChannels.chatHistory.append,
    [roleIdSchema, z.array(chatMessageSchema)],
    async (roleId, messages) => {
      await memoryDbReady()
      return saveChatMessages(roleId, messages.map((message) => externalizeRoleMessage(roleId, message)))
    },
  )
  handleValidated(
    IpcChannels.chatHistory.replaceAll,
    [roleIdSchema, z.array(chatMessageSchema)],
    (roleId, messages) => {
      replaceUnarchivedMessages(
        roleId,
        messages.map((m) => {
          const clean = externalizeRoleMessage(roleId, m)
          return {
            id: clean.dbId,
            role_id: roleId,
            room_id: clean.roomId ?? 'direct',
            role: clean.role,
            speaker_id: clean.speakerId ?? null,
            speaker_name: clean.speakerName ?? null,
            content: typeof clean.content === 'string' ? clean.content : JSON.stringify(clean.content),
            raw_performance: clean.rawPerformance ?? null,
            emotion: clean.emotion ?? null,
            voice_rel_path: clean.voiceRelPath ?? null,
            voice_duration_ms: clean.voiceDurationMs ?? null,
            ts: clean.ts ?? Date.now(),
            archived: 0,
            client_id: clean.clientId ?? null,
            translation: clean.translation ?? null,
            translation_lang: clean.translationLang ?? null,
          }
        }),
      )
      return true
    },
  )
  handleValidated(IpcChannels.chatHistory.clear, [roleIdSchema], async (roleId) => {
    await memoryDbReady()
    clearRoleMessages(roleId)
    broadcastSessionEvent({ type: 'history_compacted', roleId, archivedCount: 0 })
    return true
  })
  handleValidated(
    IpcChannels.chatHistory.setTranslation,
    [roleIdSchema, translationTargetSchema, z.string().min(1).max(20_000), z.string().max(32)],
    async (roleId, target, translation, translationLang) => {
      await memoryDbReady()
      return updateMessageTranslation(roleId, target, translation, translationLang)
    },
  )
  handleValidated(
    IpcChannels.chatHistory.archiveRange,
    [roleIdSchema, z.number().int(), z.number().int()],
    (roleId, fromId, toId) => archiveMessagesRange(roleId, fromId, toId),
  )
  handleValidated(IpcChannels.chatHistory.latestMessageId, [roleIdSchema], (roleId) =>
    latestMessageId(roleId),
  )
  handleValidated(IpcChannels.chatHistory.summaries, [roleIdSchema], (roleId) =>
    listSummaries(roleId),
  )
  handleValidated(
    IpcChannels.chatHistory.summaryAdd,
    [roleIdSchema, summarySchema],
    (roleId, s) => {
      addSummary(roleId, s)
      return true
    },
  )
  handleValidated(
    IpcChannels.chatHistory.commitCompression,
    [roleIdSchema, z.number().int(), z.number().int(), summarySchema],
    (roleId, fromId, toId, s) => commitCompression(roleId, fromId, toId, s),
  )

  handleValidated(IpcChannels.memory.get, [roleIdSchema], async (roleId) => ({
    facts: await loadFacts(roleId),
    stories: await loadStories(roleId),
    block: await getMemoryBlock(roleId),
  }))
  handleValidated(
    IpcChannels.memory.apply,
    [roleIdSchema, memoryApplyPayloadSchema],
    (roleId, payload) => applyCandidates(roleId, payload),
  )
  handleValidated(
    IpcChannels.memory.manualAdd,
    [roleIdSchema, z.string().min(1), memoryEntitySchema.optional()],
    (roleId, text, entity) => manualAddFact(roleId, text, entity),
  )
  handleValidated(IpcChannels.memory.clear, [roleIdSchema], (roleId) =>
    clearMemory(roleId),
  )
  handleValidated(IpcChannels.memory.prune, [roleIdSchema], (roleId) =>
    pruneOverflow(roleId),
  )
  handleValidated(
    IpcChannels.memory.evidence,
    [roleIdSchema, z.string().min(1)],
    (roleId, memoryId) => memoryEvidence(roleId, memoryId),
  )
  handleValidated(
    IpcChannels.memory.changes,
    [roleIdSchema, z.string().min(1), z.number().int().min(1).max(500).optional()],
    (roleId, memoryId, limit) => listMemoryChanges(roleId, memoryId, limit),
  )
  handleValidated(
    IpcChannels.memory.pending,
    [roleIdSchema, z.number().int().min(1).max(200).optional()],
    (roleId, limit) => pendingFromArchive(roleId, limit),
  )
  handleValidated(
    IpcChannels.memory.advanceCursor,
    [roleIdSchema, z.number().finite()],
    (roleId, ts) => advanceCursor(roleId, ts),
  )
  handleValidatedWithEvent(
    IpcChannels.memory.rebuild,
    [roleIdSchema, z.string().min(1)],
    async (event, roleId, confirm) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      const { response } = await dialog.showMessageBox(win!, {
        type: 'warning',
        title: '从原文重建记忆',
        message: '将清空已提取的事实和经历，从最早的对话重新提取。',
        detail: '聊天原文不受影响。重建会重新调用模型，可能较慢并产生费用；建议先备份 data 目录。',
        buttons: ['重建', '取消'],
        defaultId: 1,
        cancelId: 1,
      })
      if (response !== 0) throw new Error('已取消重建')
      const cleared = await rebuildMemory(roleId, confirm)
      await replayPendingRoleMemories(roleId)
      return cleared
    },
  )
  handleValidated(IpcChannels.memory.freezeFact, [roleIdSchema, z.string().min(1)], (roleId, factId) =>
    freezeFact(roleId, factId),
  )
  handleValidated(IpcChannels.memory.unfreezeFact, [roleIdSchema, z.string().min(1)], (roleId, factId) =>
    unfreezeFact(roleId, factId),
  )
  handleValidated(IpcChannels.memory.deleteFact, [roleIdSchema, z.string().min(1)], (roleId, factId) =>
    deleteFact(roleId, factId),
  )
  handleValidated(
    IpcChannels.memory.getRelevant,
    [roleIdSchema, z.string()],
    async (roleId, context) => ({
      block: await getMemoryBlock(roleId, context, true),
    }),
  )
}
