import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const STORE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ogg',
  '.opus',
  '.webm',
  '.mp3',
  '.flac',
  '.onnx',
  '.moc3',
])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc = (CRC_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8)) >>> 0
  }
  return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()))
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)
  return { dosTime, dosDate }
}

export interface ZipInputEntry {
  zipPath: string
  data: Buffer
  mtime?: Date
}

export function buildZipBuffer(entries: readonly ZipInputEntry[]): Buffer {
  const localChunks: Buffer[] = []
  const centralChunks: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const cleanPath = entry.zipPath.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!cleanPath || cleanPath.split('/').includes('..')) {
      throw new Error(`非法压缩包路径: ${entry.zipPath}`)
    }
    const nameBytes = Buffer.from(cleanPath, 'utf-8')
    const rawData = entry.data
    const crc = crc32(rawData)
    const ext = path.extname(cleanPath).toLowerCase()
    const useStore = rawData.byteLength < 64 || STORE_EXTS.has(ext)
    const compressed = useStore ? rawData : zlib.deflateRawSync(rawData, { level: 6 })
    const method = useStore || compressed.byteLength >= rawData.byteLength ? 0 : 8
    const payload = method === 0 ? rawData : compressed
    const { dosTime, dosDate } = dosDateTime(entry.mtime ?? new Date())
    const flags = 0x0800 // UTF-8 filename

    const localHeader = Buffer.alloc(30 + nameBytes.byteLength)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(flags, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(payload.byteLength, 18)
    localHeader.writeUInt32LE(rawData.byteLength, 22)
    localHeader.writeUInt16LE(nameBytes.byteLength, 26)
    localHeader.writeUInt16LE(0, 28)
    nameBytes.copy(localHeader, 30)

    const centralHeader = Buffer.alloc(46 + nameBytes.byteLength)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(flags, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(payload.byteLength, 20)
    centralHeader.writeUInt32LE(rawData.byteLength, 24)
    centralHeader.writeUInt16LE(nameBytes.byteLength, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)
    nameBytes.copy(centralHeader, 46)

    localChunks.push(localHeader, payload)
    centralChunks.push(centralHeader)
    offset += localHeader.byteLength + payload.byteLength
  }

  const centralDir = Buffer.concat(centralChunks)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.byteLength, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localChunks, centralDir, eocd])
}

export function writeZipArchive(entries: readonly ZipInputEntry[], destZipFile: string): void {
  fs.mkdirSync(path.dirname(destZipFile), { recursive: true })
  fs.writeFileSync(destZipFile, buildZipBuffer(entries))
}

/** 从 ZIP Central Directory 读取文件条目与偏移，无需解压整包（与服务端 Range 扫描逻辑同构） */
export function listZipEntries(zipBuf: Buffer): Array<{
  name: string
  method: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}> {
  let eocdOffset = -1
  const minPos = Math.max(0, zipBuf.byteLength - 65557)
  for (let pos = zipBuf.byteLength - 22; pos >= minPos; pos--) {
    if (zipBuf.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos
      break
    }
  }
  if (eocdOffset < 0) throw new Error('无效的 ZIP 归档：未找到中央目录尾记录')
  const count = zipBuf.readUInt16LE(eocdOffset + 10)
  const cdSize = zipBuf.readUInt32LE(eocdOffset + 12)
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16)
  if (cdOffset + cdSize > zipBuf.byteLength) throw new Error('ZIP 中央目录偏移越界')

  const out: Array<{
    name: string
    method: number
    compressedSize: number
    uncompressedSize: number
    localHeaderOffset: number
  }> = []
  let ptr = cdOffset
  for (let i = 0; i < count; i++) {
    if (zipBuf.readUInt32LE(ptr) !== 0x02014b50) throw new Error('ZIP 中央目录签名损坏')
    const method = zipBuf.readUInt16LE(ptr + 10)
    const compressedSize = zipBuf.readUInt32LE(ptr + 20)
    const uncompressedSize = zipBuf.readUInt32LE(ptr + 24)
    const nameLen = zipBuf.readUInt16LE(ptr + 28)
    const extraLen = zipBuf.readUInt16LE(ptr + 30)
    const commentLen = zipBuf.readUInt16LE(ptr + 32)
    const localHeaderOffset = zipBuf.readUInt32LE(ptr + 42)
    const name = zipBuf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf-8')
    out.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset })
    ptr += 46 + nameLen + extraLen + commentLen
  }
  return out
}

export function readZipEntryBuffer(zipBuf: Buffer, targetName: string): Buffer | null {
  const entry = listZipEntries(zipBuf).find((item) => item.name === targetName)
  if (!entry) return null
  const lh = entry.localHeaderOffset
  if (zipBuf.readUInt32LE(lh) !== 0x04034b50) throw new Error('ZIP 本地文件头损坏')
  const nameLen = zipBuf.readUInt16LE(lh + 26)
  const extraLen = zipBuf.readUInt16LE(lh + 28)
  const dataStart = lh + 30 + nameLen + extraLen
  const raw = zipBuf.subarray(dataStart, dataStart + entry.compressedSize)
  if (entry.method === 0) return Buffer.from(raw)
  if (entry.method === 8) return zlib.inflateRawSync(raw)
  throw new Error(`不支持的 ZIP 压缩方式: ${entry.method}`)
}
