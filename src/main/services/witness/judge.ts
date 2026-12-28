import fs from 'node:fs'
import { buildJudgeMessages, parseJudgeResult } from '@shared/witness/judgePrompt'
import type { WitnessFrameMeta, WitnessJudgeResult } from '@shared/witness/types'
import { callLLM } from '../llm/client'
import { composeSheet } from '../perception/screenWatch'
import type { SpoolFrame } from './spool'

const FRAMES_PER_SHEET = 4

export async function judgeSpoolBatch(
  frames: readonly SpoolFrame[],
  recentSummaries: readonly string[] = [],
): Promise<WitnessJudgeResult> {
  if (frames.length === 0) {
    return { present: false, activity: '', events: [], keep: [], summary: '' }
  }

  const dataUrls: string[] = []
  const metas: WitnessFrameMeta[] = []
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!
    const bytes = await fs.promises.readFile(frame.imagePath)
    dataUrls.push(`data:image/jpeg;base64,${bytes.toString('base64')}`)
    metas.push({
      n: i + 1,
      ts: frame.meta.ts,
      app: frame.meta.app,
      title: frame.meta.title,
      unchangedCount: frame.meta.unchangedCount,
    })
  }

  const sheets: string[] = []
  for (let i = 0; i < dataUrls.length; i += FRAMES_PER_SHEET) {
    const slice = dataUrls.slice(i, i + FRAMES_PER_SHEET)
    const labels = slice.map((_, offset) => String(i + offset + 1))
    const sheetUrl = await composeSheet(slice, labels)
    sheets.push(sheetUrl)
  }

  const messages = buildJudgeMessages({
    frames: metas,
    sheets,
    recentSummaries,
    now: frames[frames.length - 1]!.ts,
  })

  const res = await callLLM({
    slot: 'main',
    messages,
    overrides: { temperature: 0.2, maxTokens: 1200 },
  })
  return parseJudgeResult(res.content, frames.length)
}
