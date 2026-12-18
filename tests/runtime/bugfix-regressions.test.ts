import { describe, expect, it, vi } from 'vitest'
import { SpeechStreamParser, groupSpeechSegmentsByEmotion } from '@shared/dialogue/protocol'
import { buildSharedPrefixLifeTail, parseLifeDecision } from '@shared/presence/lifeLoop'
import { createDefaultRoleState } from '@shared/role/types'
import type { RoleCardEntry } from '@shared/types'
import { resolveRoleAvatarSrc, resolveRolePortraitSource } from '@/lib/avatar'
import { previewFromMessages } from '@/features/chat/sessionPreview'

describe('语音切分与离线气泡分组回归', () => {
  it('流式首段不会把短称呼或纯英文人名切出独立碎片', () => {
    const parserZh = new SpeechStreamParser()
    const zhItems = [...parserZh.feed('Vedal，下午好呀。<e:happy>这个点你总算冒泡了。'), ...parserZh.flush()]
    expect(zhItems[0]?.text).toBe('Vedal，下午好呀。')
    expect(zhItems[1]?.text).toBe('这个点你总算冒泡了。')
    expect(zhItems[1]?.emotion).toBe('happy')

    const parserJa = new SpeechStreamParser()
    const jaItems = [...parserJa.feed('ドクター、おはよう。'), ...parserJa.flush()]
    expect(jaItems[0]?.text).toBe('ドクター、おはよう。')
  })

  it('离线气泡语音按情绪切换合并连续句子', () => {
    const kal = groupSpeechSegmentsByEmotion(
      'ドクター、表情が固まっているな。<e:neutral> 何か引っかかるものでもあったか。',
    )
    expect(kal).toEqual([
      { text: 'ドクター、表情が固まっているな。何か引っかかるものでもあったか。', emotion: 'neutral' },
    ])

    const neuro = groupSpeechSegmentsByEmotion(
      'Vedal，下午好呀。<e:happy> 这个点你总算冒泡了，我还以为你要睡到晚饭呢。',
    )
    expect(neuro).toEqual([
      { text: 'Vedal，下午好呀。', emotion: 'neutral' },
      { text: '这个点你总算冒泡了，我还以为你要睡到晚饭呢。', emotion: 'happy' },
    ])
  })
})

describe('角色头像解析回归', () => {
  const layeredCard: RoleCardEntry = {
    id: 'kaltsit',
    folderName: 'kaltsit',
    name: '凯尔希',
    displayName: "凯尔希 Kal'tsit",
    windowMode: 'mate',
    persona: { description: '医生', personality: '冷静' },
    performance: { mode: 'layered-sprite' },
    layeredSpriteFrames: {
      baseUrl: 'opengal://roles/kaltsit/sprites/layered/base.png',
      expressions: {},
    },
    rootPath: '/roles/kaltsit',
  }

  it('layered-sprite 角色即使没有 spriteFrames 也能解析出底图并标记自动裁头', () => {
    expect(resolveRolePortraitSource(layeredCard)).toEqual({
      url: 'opengal://roles/kaltsit/sprites/layered/base.png',
      needsHeadCrop: true,
    })
    expect(resolveRoleAvatarSrc(layeredCard)).toBe('opengal://roles/kaltsit/sprites/layered/base.png')
    expect(resolveRoleAvatarSrc(layeredCard, 'data:image/png;base64,cropped')).toBe('data:image/png;base64,cropped')
  })

  it('显式 avatarFileUrl 优先且不再裁头', () => {
    const withAvatar: RoleCardEntry = {
      ...layeredCard,
      avatarFileUrl: 'opengal://roles/kaltsit/avatar.png',
    }
    expect(resolveRolePortraitSource(withAvatar)).toEqual({
      url: 'opengal://roles/kaltsit/avatar.png',
      needsHeadCrop: false,
    })
    expect(resolveRoleAvatarSrc(withAvatar, 'data:image/png;base64,other')).toBe(
      'opengal://roles/kaltsit/avatar.png',
    )
  })
})

describe('Life 循环防 observe_screen 空转回归', () => {
  it('屏幕观察关闭或刚观察过时，提示词不再提供 observe_screen 且解析层强制降级并拉长间隔', () => {
    const tail = buildSharedPrefixLifeTail({
      now: Date.now(),
      roleName: 'Neuro',
      state: createDefaultRoleState(Date.now()),
      recentLifeLogs: [],
      activeWindowTitle: 'OpenGal',
      canSpeakToUser: true,
      canObserveScreen: false,
    })
    expect(tail).not.toContain('change_outfit|observe_screen')
    expect(tail).toContain('请勿重复选择 observe_screen')

    const downgraded = parseLifeDecision(
      JSON.stringify({
        thought: '还是想看屏幕',
        mood: 'thinking',
        energyDelta: 0,
        activity: '瞄屏幕',
        action: { type: 'observe_screen' },
        nextTickSec: 45,
      }),
      { allowSpeak: true, allowObserveScreen: false },
    )
    expect(downgraded.action.type).toBe('rest')
    expect(downgraded.nextTickSec).toBeGreaterThanOrEqual(180)
  })
})

describe('侧栏摘要翻译一致性', () => {
  it('译文模式下优先展示已持久化的译文', () => {
    const messages = [
      {
        role: 'assistant' as const,
        content: 'ドクター、表情が固まっているな。',
        translation: '博士，表情僵住了啊。',
        ts: 1000,
      },
    ]
    expect(previewFromMessages(messages, { preferTranslation: true })).toEqual({
      text: '博士，表情僵住了啊。',
      ts: 1000,
    })
    expect(previewFromMessages(messages, { preferTranslation: false })).toEqual({
      text: 'ドクター、表情が固まっているな。',
      ts: 1000,
    })
  })
})

describe('ASR 多窗口单主控投递回归', () => {
  it('双窗口同时订阅 ASR 时，asr:final 只投递给主采集窗口，asr:partial 广播给所有订阅者', async () => {
    vi.resetModules()
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const win1Send = vi.fn()
    const win2Send = vi.fn()
    const win1 = {
      isDestroyed: () => false,
      webContents: { id: 101, send: win1Send, once: vi.fn() },
    }
    const win2 = {
      isDestroyed: () => false,
      webContents: { id: 102, send: win2Send, once: vi.fn() },
    }
    const cbHolder: { fn: ((text: string, partial: boolean) => void) | null } = { fn: null }

    vi.doMock('electron', () => ({
      ipcMain: {
        handle: (ch: string, fn: (...args: unknown[]) => unknown) => handlers.set(ch, fn),
        on: vi.fn(),
      },
      BrowserWindow: {
        getAllWindows: () => [win1, win2],
        fromWebContents: (wc: { id: number }) => (wc.id === 101 ? win1 : win2),
      },
    }))
    vi.doMock('../../src/main/services/asr/factory', () => ({
      getEngine: () => ({
        isRunning: () => true,
        start: async () => {},
        stop: () => {},
        feed: () => {},
        setSpeechStartCallback: () => {},
        setResultCallback: (cb: ((text: string, partial: boolean) => void) | null) => {
          cbHolder.fn = cb
        },
      }),
    }))

    const { registerAsrIpc } = await import('../../src/main/ipc/asrIpc')
    registerAsrIpc()
    const startHandler = handlers.get('asr:start')!
    await startHandler({ sender: win1.webContents })
    await startHandler({ sender: win2.webContents })

    cbHolder.fn?.('正在说话', true)
    expect(win1Send).toHaveBeenCalledWith('asr:partial', '正在说话')
    expect(win2Send).toHaveBeenCalledWith('asr:partial', '正在说话')

    cbHolder.fn?.('你好呀', false)
    expect(win1Send).toHaveBeenCalledWith('asr:final', '你好呀')
    expect(win2Send).not.toHaveBeenCalledWith('asr:final', '你好呀')
  })
})
