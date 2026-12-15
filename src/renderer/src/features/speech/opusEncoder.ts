import {
  concatFloat32Arrays,
  decodeWavToMonoFloat32,
  encodeMonoFloat32AsWav,
  muxOpusPacketsToOgg,
  resampleMonoTo48k,
  type OpusPacketFrame,
} from '@shared/speech/oggOpusMuxer'

export interface EncodedVoiceArchive {
  bytes: Uint8Array<ArrayBuffer>
  ext: 'ogg' | 'wav'
  mimeType: string
  durationMs: number
}

interface WebCodecsAudioDataCtor {
  new (init: {
    format: 'f32'
    sampleRate: number
    numberOfFrames: number
    numberOfChannels: number
    timestamp: number
    data: Float32Array<ArrayBuffer>
  }): { close(): void }
}

interface WebCodecsAudioEncoderCtor {
  new (init: {
    output: (chunk: { byteLength: number; duration?: number; copyTo(dest: Uint8Array): void }) => void
    error: (err: Error) => void
  }): {
    configure(cfg: {
      codec: string
      sampleRate: number
      numberOfChannels: number
      bitrate: number
    }): void
    encode(data: { close(): void }): void
    flush(): Promise<void>
    close(): void
  }
}

/**
 * 利用 Chromium 内置原生 libopus (WebCodecs AudioEncoder) 将一段或多段音频压缩为约 28kbps 的标准 .ogg (Opus)。
 * 若传入本身已是 audio/ogg (如云端 Opus TTS)，直接原样复用。
 */
export async function encodeSegmentsToRoleVoiceArchive(
  segments: ReadonlyArray<{ audio: Uint8Array; mimeType: string }>,
): Promise<EncodedVoiceArchive | null> {
  if (segments.length === 0) return null

  if (segments.length === 1 && segments[0]!.mimeType.includes('ogg')) {
    const single = segments[0]!
    const copy = new Uint8Array(new ArrayBuffer(single.audio.byteLength))
    copy.set(single.audio)
    return {
      bytes: copy,
      ext: 'ogg',
      mimeType: 'audio/ogg',
      durationMs: Math.max(500, Math.round((copy.byteLength * 8) / 28)),
    }
  }

  const pcm48kChunks: Float32Array[] = []
  let totalDurationMs = 0
  for (const seg of segments) {
    const decoded = decodeWavToMonoFloat32(seg.audio)
    if (!decoded || decoded.samples.length === 0) continue
    pcm48kChunks.push(resampleMonoTo48k(decoded.samples, decoded.sampleRate))
    totalDurationMs += decoded.durationMs
  }
  if (pcm48kChunks.length === 0) return null

  const merged48k = concatFloat32Arrays(pcm48kChunks, 2400)
  const durationMs = Math.max(totalDurationMs, Math.round((merged48k.length / 48_000) * 1000))

  const g = globalThis as unknown as {
    AudioEncoder?: WebCodecsAudioEncoderCtor
    AudioData?: WebCodecsAudioDataCtor
  }

  if (typeof g.AudioEncoder === 'function' && typeof g.AudioData === 'function') {
    try {
      const frames: OpusPacketFrame[] = []
      const FRAME_SAMPLES = 960 // 20ms @ 48kHz
      let encoderError: Error | null = null

      const encoder = new g.AudioEncoder({
        output: (chunk) => {
          const pkt = new Uint8Array(chunk.byteLength)
          chunk.copyTo(pkt)
          const samples48k = chunk.duration
            ? Math.max(120, Math.round((chunk.duration / 1_000_000) * 48_000))
            : FRAME_SAMPLES
          frames.push({ data: pkt, samples48k })
        },
        error: (err) => {
          encoderError = err
        },
      })

      encoder.configure({
        codec: 'opus',
        sampleRate: 48_000,
        numberOfChannels: 1,
        bitrate: 28_000,
      })

      for (let offset = 0; offset < merged48k.length; offset += FRAME_SAMPLES) {
        const frameBuf = new Float32Array(new ArrayBuffer(FRAME_SAMPLES * 4))
        const slice = merged48k.subarray(offset, Math.min(offset + FRAME_SAMPLES, merged48k.length))
        frameBuf.set(slice, 0)
        const audioData = new g.AudioData({
          format: 'f32',
          sampleRate: 48_000,
          numberOfFrames: FRAME_SAMPLES,
          numberOfChannels: 1,
          timestamp: Math.round((offset / 48_000) * 1_000_000),
          data: frameBuf,
        })
        encoder.encode(audioData)
        audioData.close()
      }

      await encoder.flush()
      encoder.close()

      if (!encoderError && frames.length > 0) {
        const oggBytes = muxOpusPacketsToOgg(frames, { inputSampleRate: 48_000 })
        return {
          bytes: oggBytes,
          ext: 'ogg',
          mimeType: 'audio/ogg',
          durationMs,
        }
      }
    } catch {
      // WebCodecs 不可用时回退 WAV
    }
  }

  return {
    bytes: encodeMonoFloat32AsWav(merged48k, 48_000),
    ext: 'wav',
    mimeType: 'audio/wav',
    durationMs,
  }
}
