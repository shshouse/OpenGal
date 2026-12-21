import { describe, expect, it } from 'vitest'
import { accentHsl, dominantColor, isUnsetRoleColor } from '../../src/renderer/src/lib/roleAccent'

function pixels(colors: Array<[number, number, number, number]>): Uint8ClampedArray {
  return new Uint8ClampedArray(colors.flat())
}

describe('role accent', () => {
  it('treats the creation default blue and empty values as unset', () => {
    expect(isUnsetRoleColor(undefined)).toBe(true)
    expect(isUnsetRoleColor('')).toBe(true)
    expect(isUnsetRoleColor('#3b82f6')).toBe(true)
    expect(isUnsetRoleColor('#e879a6')).toBe(false)
  })

  it('converts hex to tailwind hsl channels', () => {
    expect(accentHsl('#e879a6')).toBe('336 71% 69%')
  })

  it('lifts dark colors and tames neon ones so they read on a dark background', () => {
    expect(accentHsl('#1a0a40')).toBe('258 73% 58%')
    expect(accentHsl('#00ff00')).toBe('120 85% 58%')
    expect(accentHsl('#f0f0ff')).toBe('240 85% 72%')
  })

  it('expands shorthand hex and rejects invalid input', () => {
    expect(accentHsl('#f00')).toBe('0 85% 58%')
    expect(accentHsl('red')).toBeNull()
  })

  it('picks the most saturated hue family and ignores grey, dark and transparent pixels', () => {
    const image = pixels([
      [128, 128, 128, 255],
      [130, 130, 130, 255],
      [10, 10, 10, 255],
      [255, 0, 0, 0],
      [52, 211, 153, 255],
      [60, 200, 150, 255],
      [200, 60, 60, 255],
    ])
    expect(dominantColor(image)).toBe('#38ce98')
  })

  it('returns null when nothing colorful is found', () => {
    expect(dominantColor(pixels([[120, 120, 120, 255], [250, 250, 250, 255]]))).toBeNull()
  })
})
