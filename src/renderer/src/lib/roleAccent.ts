const DEFAULT_ROLE_COLOR = '#3b82f6'
const MAX_SATURATION = 85
const MIN_LIGHTNESS = 58
const MAX_LIGHTNESS = 72

type Rgb = [number, number, number]

function parseHex(hex: string): Rgb | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  const digits = match?.[1]
  if (!digits) return null
  const body = digits.length === 3 ? [...digits].map((c) => c + c).join('') : digits
  return [0, 2, 4].map((i) => parseInt(body.slice(i, i + 2), 16)) as Rgb
}

function rgbToHsl([r, g, b]: Rgb): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h: number
  if (max === rn) h = ((gn - bn) / d + 6) % 6
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return { h: h * 60, s, l }
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
}

/** 角色创建时默认填的蓝色等同于没选 */
export function isUnsetRoleColor(color: string | null | undefined): boolean {
  return !color || !color.trim() || color.trim().toLowerCase() === DEFAULT_ROLE_COLOR
}

/** 输出 Tailwind `hsl(var(--role))` 用的通道值，并把明度饱和度收进深色背景上可读的区间 */
export function accentHsl(hex: string): string | null {
  const rgb = parseHex(hex)
  if (!rgb) return null
  const { h, s, l } = rgbToHsl(rgb)
  const sat = Math.min(MAX_SATURATION, Math.round(s * 100))
  const light = Math.min(MAX_LIGHTNESS, Math.max(MIN_LIGHTNESS, Math.round(l * 100)))
  return `${Math.round(h) % 360} ${sat}% ${light}%`
}

/** RGBA 像素里按 30° 色相分桶，以饱和度加权选出最主要的颜色 */
export function dominantColor(data: Uint8ClampedArray): string | null {
  const buckets = new Map<number, { weight: number; sum: Rgb; count: number }>()
  for (let i = 0; i + 3 < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 128) continue
    const rgb: Rgb = [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0]
    const { h, s, l } = rgbToHsl(rgb)
    if (s < 0.25 || l < 0.15 || l > 0.9) continue
    const key = Math.floor(h / 30) % 12
    const bucket = buckets.get(key) ?? { weight: 0, sum: [0, 0, 0], count: 0 }
    bucket.weight += s
    bucket.count += 1
    bucket.sum = [bucket.sum[0] + rgb[0], bucket.sum[1] + rgb[1], bucket.sum[2] + rgb[2]]
    buckets.set(key, bucket)
  }
  let best: { weight: number; sum: Rgb; count: number } | null = null
  for (const bucket of buckets.values()) {
    if (!best || bucket.weight > best.weight) best = bucket
  }
  if (!best) return null
  const { sum, count } = best
  return toHex([sum[0] / count, sum[1] / count, sum[2] / count])
}

const SAMPLE_SIZE = 48
const extracted = new Map<string, Promise<string | null>>()

/** 从头像或立绘取主色；图片跨域或加载失败时返回 null */
export function extractImageColor(url: string): Promise<string | null> {
  const cached = extracted.get(url)
  if (cached) return cached
  const task = new Promise<string | null>((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = SAMPLE_SIZE
        canvas.height = SAMPLE_SIZE
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) return resolve(null)
        ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE)
        resolve(dominantColor(ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data))
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = url
  })
  extracted.set(url, task)
  return task
}
