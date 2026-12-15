import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listRoleCardsDetailed } from '../../src/main/services/role/cardLoader'
import { validateRoleCard } from '../../src/shared/role/cardSchema'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'og-mod-manifest-'))
const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'og-mod-manifest-data-'))
const previous = process.env.OPENGAL_MOD_ROOT
const previousData = process.env.OPENGAL_DATA_DIR

function writeCard(folder: string, manifest: unknown, legacy?: unknown) {
  const dir = path.join(root, 'Role', folder)
  fs.mkdirSync(dir, { recursive: true })
  if (manifest) fs.writeFileSync(path.join(dir, 'opengal.json'), JSON.stringify(manifest))
  if (legacy) fs.writeFileSync(path.join(dir, 'role.json'), JSON.stringify(legacy))
}

const persona = {
  description: '来自 opengal.json',
  personality: '温柔',
}

beforeAll(() => {
  process.env.OPENGAL_MOD_ROOT = root
  process.env.OPENGAL_DATA_DIR = dataRoot
  writeCard(
    'sonetto',
    {
      schemaVersion: 1,
      id: 'sonetto',
      name: '十四行诗',
      displayName: '十四行诗',
      language: 'zh',
      windowMode: 'mate',
      color: '#C75B39',
      persona,
      performance: { mode: 'live2d', live2d: { modelPath: 'model/a.model3.json' } },
      resources: {
        expressions: ['neutral', 'happy', 'shy'],
        motions: ['Idle', 'wink'],
        motionLabels: { wink: '眨眼打招呼' },
      },
      voice: {
        engine: 'genie',
        config: 'voice/config.json',
        emotions: {
          happy: { referenceAudio: 'voice/happy.wav', referenceText: '太好了！' },
          shy: { referenceAudio: 'voice/shy.wav', referenceText: '那个……' },
        },
      },
    },
    { id: 'sonetto', name: '旧卡', displayName: '旧卡', persona: { description: '来自 role.json', personality: '旧' } },
  )

  writeCard('legacy-only', null, {
    id: 'legacy-only',
    name: '旧角色',
    displayName: '旧角色',
    performance: { mode: 'live2d', live2d: { modelPath: 'model/b.model3.json' } },
    persona: { description: '只有 role.json', personality: '旧' },
  })

  writeCard('text-only', {
    schemaVersion: 1,
    id: 'text-only',
    name: '纯文字角色',
    persona,
  })

  writeCard('sprite', {
    id: 'sprite',
    name: '立绘',
    windowMode: 'theater',
    persona,
    performance: { mode: 'sprite', sprite: { spriteDir: 'sprites', defaultSprite: 'idle.png' } },
  })
  const sprites = path.join(root, 'Role', 'sprite', 'sprites')
  fs.mkdirSync(sprites, { recursive: true })
  fs.writeFileSync(path.join(sprites, 'idle.png'), 'idle')
  fs.writeFileSync(path.join(sprites, 'talk.png'), 'talk')

  writeCard('layered', {
    schemaVersion: 1,
    id: 'layered',
    name: '差分立绘角色',
    persona,
    performance: {
      mode: 'layered-sprite',
      layeredSprite: {
        base: 'art/base.png',
        width: 1080,
        height: 1920,
        expressions: {
          happy: { patch: 'art/face_happy.png', x: 412, y: 168 },
          shy: 'art/face_shy_full.png',
        },
      },
    },
  })
  const layeredArt = path.join(root, 'Role', 'layered', 'art')
  fs.mkdirSync(layeredArt, { recursive: true })
  fs.writeFileSync(path.join(layeredArt, 'base.png'), 'base')
  fs.writeFileSync(path.join(layeredArt, 'face_happy.png'), 'happy')
  fs.writeFileSync(path.join(layeredArt, 'face_shy_full.png'), 'shy')
})

afterAll(() => {
  if (previous === undefined) delete process.env.OPENGAL_MOD_ROOT
  else process.env.OPENGAL_MOD_ROOT = previous
  if (previousData === undefined) delete process.env.OPENGAL_DATA_DIR
  else process.env.OPENGAL_DATA_DIR = previousData
  fs.rmSync(root, { recursive: true, force: true })
  fs.rmSync(dataRoot, { recursive: true, force: true })
})

describe('统一 opengal.json 清单与四档外观/多情绪音色规范', () => {
  it('立绘帧转换为模组 URL，缺少的可选帧不影响加载', () => {
    const frames = listRoleCardsDetailed().find((item) => item.entry.id === 'sprite')?.entry.spriteFrames
    expect(frames?.idle).toBe('opengal://mods/Role/sprite/sprites/idle.png')
    expect(frames?.talk).toBe('opengal://mods/Role/sprite/sprites/talk.png')
    expect(frames?.blink).toBeUndefined()
  })

  it('只认唯一标准 opengal.json，不再回退加载散装 role.json', () => {
    const loaded = listRoleCardsDetailed()
    const sonetto = loaded.find((item) => item.entry.id === 'sonetto')
    expect(sonetto?.entry.persona.description).toBe('来自 opengal.json')
    expect(loaded.find((item) => item.entry.id === 'legacy-only')).toBeUndefined()
  })

  it('支持无外观（mode: none）纯设定角色卡', () => {
    const textOnly = listRoleCardsDetailed().find((item) => item.entry.id === 'text-only')
    expect(textOnly?.entry.performance.mode).toBe('none')
    expect(textOnly?.entry.staticCapabilities?.expressions).toContain('neutral')
  })

  it('支持 Galgame 差分叠层立绘（layered-sprite）局部贴片坐标与整图差分并自动汇总静态表情', () => {
    const layered = listRoleCardsDetailed().find((item) => item.entry.id === 'layered')?.entry
    expect(layered?.layeredSpriteFrames?.baseUrl).toBe('opengal://mods/Role/layered/art/base.png')
    expect(layered?.layeredSpriteFrames?.expressions.happy).toEqual({
      url: 'opengal://mods/Role/layered/art/face_happy.png',
      x: 412,
      y: 168,
    })
    expect(layered?.layeredSpriteFrames?.expressions.shy).toEqual({
      url: 'opengal://mods/Role/layered/art/face_shy_full.png',
      x: 0,
      y: 0,
    })
    expect(layered?.staticCapabilities?.expressions).toEqual(expect.arrayContaining(['neutral', 'happy', 'shy']))
  })

  it('静态提取 resources 表情/动作语义标签与 voice.emotions 多情绪样本，不依赖画布挂载', () => {
    const card = listRoleCardsDetailed().find((item) => item.entry.id === 'sonetto')?.entry
    expect(card?.voice?.configRef).toBe('voice/config.json')
    expect(card?.voice?.emotions?.happy?.referenceAudio).toBe('voice/happy.wav')
    expect(card?.staticCapabilities?.expressions).toEqual(['neutral', 'happy', 'shy'])
    expect(card?.staticCapabilities?.motions).toEqual(['Idle', 'wink'])
    expect(card?.staticCapabilities?.motionLabels).toEqual({ wink: '眨眼打招呼' })
    expect(card?.staticCapabilities?.voiceEmotions).toEqual(['happy', 'shy'])
  })

  it('拦截引用 .ckpt / .pth / .pkl 等危险反序列化权重的角色卡', () => {
    const bad = validateRoleCard({
      id: 'unsafe',
      name: '危险角色',
      persona,
      voice: {
        engine: 'gpt-sovits',
        referenceAudio: 'voice/weights.ckpt',
      },
    })
    expect(bad.ok).toBe(false)
    expect(bad.issues.some((i) => i.code === 'unsafe-asset')).toBe(true)
  })
})
