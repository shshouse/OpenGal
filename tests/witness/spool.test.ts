import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  capSpoolFrames,
  deleteSpoolFrames,
  incrementLastSpoolUnchanged,
  listSpoolFrames,
  pruneOldSpoolFrames,
  writeSpoolFrame,
} from '../../src/main/services/witness/spool'

describe('陪伴见证临时帧队列', () => {
  let root = ''

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'og-witness-spool-'))
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('支持写入、按时间排序、递增静止计数、上限裁剪、超时清理与删除空目录', () => {
    const base = 1_760_000_000_000
    const f1 = writeSpoolFrame(
      { ts: base - 30 * 3600_000, jpegBytes: Buffer.from('jpg1'), app: 'Old', title: 'Old', displayIds: ['1'] },
      root,
    )
    const f2 = writeSpoolFrame(
      { ts: base, jpegBytes: Buffer.from('jpg2'), app: 'Game', title: 'Detroit', displayIds: ['1'] },
      root,
    )
    const f3 = writeSpoolFrame(
      { ts: base + 5_000, jpegBytes: Buffer.from('jpg3'), app: 'Game', title: 'Detroit', displayIds: ['1'] },
      root,
    )
    const f4 = writeSpoolFrame(
      { ts: base + 10_000, jpegBytes: Buffer.from('jpg4'), app: 'Game', title: 'Detroit', displayIds: ['1'] },
      root,
    )

    expect(incrementLastSpoolUnchanged(f2)).toBe(true)
    const all = listSpoolFrames(root)
    expect(all.map((f) => f.ts)).toEqual([f1.ts, f2.ts, f3.ts, f4.ts])
    expect(all[1]?.meta.unchangedCount).toBe(1)

    expect(pruneOldSpoolFrames(24 * 3600_000, base + 20_000, root)).toBe(1)
    expect(listSpoolFrames(root).map((f) => f.ts)).toEqual([f2.ts, f3.ts, f4.ts])

    expect(capSpoolFrames(2, root)).toBe(1)
    const remaining = listSpoolFrames(root)
    expect(remaining.map((f) => f.ts)).toEqual([f3.ts, f4.ts])

    expect(deleteSpoolFrames(remaining, root)).toBe(2)
    expect(listSpoolFrames(root)).toHaveLength(0)
    expect(fs.readdirSync(root)).toHaveLength(0)
  })
})
