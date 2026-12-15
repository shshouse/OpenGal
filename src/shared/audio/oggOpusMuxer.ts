/**
 * RFC 7845 标准 Ogg-Opus 容器封装器与 WAV PCM 解码拼接工具（零外部依赖，纯标准字节操作）。
 */

const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let r = i << 24
    for (let j = 0; j < 8; j++) {
      r = (r & 0x80000000) !== 0 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0
    }
    table[i] = r >>> 0
  }
  return table
})()

export function oggCrc32(page: Uint8Array): number {
  let crc = 0
  for (let i = 0; i < page.length; i++) {
    crc = (((crc << 8) >>> 0) ^ OGG_CRC_TABLE[((crc >>> 24) ^ page[i]!) & 0xff]!) >>> 0
  }
  return crc >>> 0
}

function buildOggPage(opts: {
  headerType: number
  granulePos: bigint
  serialNo: number
  pageSeq: number
  packets: readonly Uint8Array[]
}): Uint8Array {
  const segmentTable: number[] = []
  let payloadLen = 0
  for (const pkt of opts.packets) {
    payloadLen += pkt.byteLength
    let remaining = pkt.byteLength
    while (remaining >= 255) {
      segmentTable.push(255)
      remaining -= 255
    }
    segmentTable.push(remaining)
  }

  const headerLen = 27 + segmentTable.length
  const page = new Uint8Array(headerLen + payloadLen)
  const view = new DataView(page.buffer)

  // "OggS"
  page[0] = 0x4f
  page[1] = 0x67
  page[2] = 0x67
  page[3] = 0x53
  page[4] = 0x00 // stream_structure_version
  page[5] = opts.headerType
  view.setBigInt64(6, opts.granulePos, true)
  view.setUint32(14, opts.serialNo >>> 0, true)
  view.setUint32(18, opts.pageSeq >>> 0, true)
  view.setUint32(22, 0, true) // CRC placeholder
  page[26] = segmentTable.length
  for (let i = 0; i < segmentTable.length; i++) {
    page[27 + i] = segmentTable[i]!
  }

  let offset = headerLen
  for (const pkt of opts.packets) {
    page.set(pkt, offset)
    offset += pkt.byteLength
  }

  view.setUint32(22, oggCrc32(page), true)
  return page
}

export interface OpusPacketFrame {
  data: Uint8Array
  samples48k: number
}

export function muxOpusPacketsToOgg(
  frames: readonly OpusPacketFrame[],
  opts: { inputSampleRate?: number; preSkip?: number; serialNo?: number } = {},
): Uint8Array<ArrayBuffer> {
  const inputRate = opts.inputSampleRate ?? 48_000
  const preSkip = opts.preSkip ?? 312
  const serialNo = opts.serialNo ?? 0x4f47_5631

  // Page 0: OpusHead (19 bytes)
  const opusHead = new Uint8Array(19)
  const headView = new DataView(opusHead.buffer)
  opusHead.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0) // "OpusHead"
  opusHead[8] = 1 // version
  opusHead[9] = 1 // mono
  headView.setUint16(10, preSkip, true)
  headView.setUint32(12, inputRate, true)
  headView.setInt16(16, 0, true) // output gain
  opusHead[18] = 0 // channel mapping family

  // Page 1: OpusTags
  const vendor = new TextEncoder().encode('OpenGal')
  const opusTags = new Uint8Array(8 + 4 + vendor.byteLength + 4)
  const tagsView = new DataView(opusTags.buffer)
  opusTags.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0) // "OpusTags"
  tagsView.setUint32(8, vendor.byteLength, true)
  opusTags.set(vendor, 12)
  tagsView.setUint32(12 + vendor.byteLength, 0, true)

  const pages: Uint8Array[] = []
  let pageSeq = 0
  pages.push(
    buildOggPage({
      headerType: 0x02, // BOS
      granulePos: 0n,
      serialNo,
      pageSeq: pageSeq++,
      packets: [opusHead],
    }),
  )
  pages.push(
    buildOggPage({
      headerType: 0x00,
      granulePos: 0n,
      serialNo,
      pageSeq: pageSeq++,
      packets: [opusTags],
    }),
  )

  const PACKETS_PER_PAGE = 25
  let granule = BigInt(preSkip)

  if (frames.length === 0) {
    pages.push(
      buildOggPage({
        headerType: 0x04, // EOS
        granulePos: granule,
        serialNo,
        pageSeq: pageSeq++,
        packets: [],
      }),
    )
  } else {
    for (let i = 0; i < frames.length; i += PACKETS_PER_PAGE) {
      const batch = frames.slice(i, i + PACKETS_PER_PAGE)
      for (const f of batch) {
        granule += BigInt(Math.max(1, f.samples48k))
      }
      const isLast = i + PACKETS_PER_PAGE >= frames.length
      pages.push(
        buildOggPage({
          headerType: isLast ? 0x04 : 0x00,
          granulePos: granule,
          serialNo,
          pageSeq: pageSeq++,
          packets: batch.map((b) => b.data),
        }),
      )
    }
  }

  const totalBytes = pages.reduce((sum, p) => sum + p.byteLength, 0)
  const out = new Uint8Array(new ArrayBuffer(totalBytes))
  let pos = 0
  for (const p of pages) {
    out.set(p, pos)
    pos += p.byteLength
  }
  return out
}

export interface DecodedWavPcm {
  sampleRate: number
  samples: Float32Array
  durationMs: number
}

export function decodeWavToMonoFloat32(wavBytes: Uint8Array): DecodedWavPcm | null {
  if (wavBytes.byteLength < 44) return null
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength)
  const riff =
    String.fromCharCode(wavBytes[0]!, wavBytes[1]!, wavBytes[2]!, wavBytes[3]!) === 'RIFF' &&
    String.fromCharCode(wavBytes[8]!, wavBytes[9]!, wavBytes[10]!, wavBytes[11]!) === 'WAVE'
  if (!riff) return null

  let offset = 12
  let audioFormat = 1
  let numChannels = 1
  let sampleRate = 32_000
  let bitsPerSample = 16
  let dataStart = -1
  let dataSize = 0

  while (offset + 8 <= wavBytes.byteLength) {
    const id = String.fromCharCode(
      wavBytes[offset]!,
      wavBytes[offset + 1]!,
      wavBytes[offset + 2]!,
      wavBytes[offset + 3]!,
    )
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (id === 'fmt ' && body + 16 <= wavBytes.byteLength) {
      audioFormat = view.getUint16(body, true)
      numChannels = Math.max(1, view.getUint16(body + 2, true))
      sampleRate = Math.max(8_000, view.getUint32(body + 4, true))
      bitsPerSample = view.getUint16(body + 14, true)
    } else if (id === 'data') {
      dataStart = body
      dataSize = Math.min(size, wavBytes.byteLength - body)
      break
    }
    offset = body + size + (size % 2)
  }

  if (dataStart < 0 || dataSize <= 0) return null
  const bytesPerSample = Math.max(1, bitsPerSample >> 3)
  const frameStride = bytesPerSample * numChannels
  const frameCount = Math.floor(dataSize / frameStride)
  if (frameCount <= 0) return null

  const mono = new Float32Array(frameCount)
  for (let f = 0; f < frameCount; f++) {
    let acc = 0
    for (let ch = 0; ch < numChannels; ch++) {
      const p = dataStart + f * frameStride + ch * bytesPerSample
      if (audioFormat === 3 && bitsPerSample === 32) {
        acc += view.getFloat32(p, true)
      } else if (bitsPerSample === 16) {
        acc += view.getInt16(p, true) / 32768
      } else if (bitsPerSample === 8) {
        acc += (wavBytes[p]! - 128) / 128
      } else if (bitsPerSample === 24) {
        const b0 = wavBytes[p]!
        const b1 = wavBytes[p + 1]!
        const b2 = wavBytes[p + 2]!
        const signed = ((b2 << 24) | (b1 << 16) | (b0 << 8)) >> 8
        acc += signed / 8388608
      }
    }
    mono[f] = Math.max(-1, Math.min(1, acc / numChannels))
  }

  return {
    sampleRate,
    samples: mono,
    durationMs: Math.round((frameCount / sampleRate) * 1000),
  }
}

/** 线性重采样到 48kHz 单声道，供 Opus 编码与多段情绪语音无缝拼接 */
export function resampleMonoTo48k(samples: Float32Array, fromRate: number): Float32Array {
  if (fromRate === 48_000 || samples.length === 0) return samples
  const ratio = fromRate / 48_000
  const outLen = Math.max(1, Math.round(samples.length / ratio))
  const out = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio
    const idx = Math.floor(srcPos)
    const frac = srcPos - idx
    const s0 = samples[Math.min(idx, samples.length - 1)]!
    const s1 = samples[Math.min(idx + 1, samples.length - 1)]!
    out[i] = s0 + (s1 - s0) * frac
  }
  return out
}

export function concatFloat32Arrays(chunks: readonly Float32Array[], gapSamples48k = 2400): Float32Array {
  if (chunks.length === 0) return new Float32Array(0)
  if (chunks.length === 1) return chunks[0]!
  const total =
    chunks.reduce((sum, c) => sum + c.length, 0) + gapSamples48k * Math.max(0, chunks.length - 1)
  const out = new Float32Array(total)
  let offset = 0
  chunks.forEach((chunk, idx) => {
    out.set(chunk, offset)
    offset += chunk.length
    if (idx + 1 < chunks.length) offset += gapSamples48k
  })
  return out
}

export function encodeMonoFloat32AsWav(samples: Float32Array, sampleRate = 32_000): Uint8Array<ArrayBuffer> {
  const pcmBytes = samples.length * 2
  const out = new Uint8Array(new ArrayBuffer(44 + pcmBytes))
  const view = new DataView(out.buffer)
  out.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  view.setUint32(4, 36 + pcmBytes, true)
  out.set([0x57, 0x41, 0x56, 0x45], 8) // WAVE
  out.set([0x66, 0x6d, 0x74, 0x20], 12) // fmt 
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  out.set([0x64, 0x61, 0x74, 0x61], 36) // data
  view.setUint32(40, pcmBytes, true)
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]!))
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true)
  }
  return out
}
