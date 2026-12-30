import { afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isSafePublicHttpsUrl, validatePublishCompliance } from '@shared/extension/workshop'
import { readRoleVoiceConfig, resolveRoleVoiceFile } from '../../src/main/services/role/cardLoader'
import {
  exportDraftAsModPack,
  finalizeWorkshopDraftToRole,
  getWorkshopDraft,
  saveWorkshopDraft,
} from '../../src/main/services/role/workshop'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'og-workshop-test-'))
const prevDataDir = process.env.OPENGAL_DATA_DIR
process.env.OPENGAL_DATA_DIR = path.join(tmpRoot, 'data')

afterAll(() => {
  if (prevDataDir === undefined) delete process.env.OPENGAL_DATA_DIR
  else process.env.OPENGAL_DATA_DIR = prevDataDir
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

describe('角色工坊沙盒与 MikuMod 发布合规守卫', () => {
  it('拦截内网 SSRF 与非 HTTPS 素材地址', () => {
    expect(isSafePublicHttpsUrl('https://cdn.example.com/portrait.png')).toBe(true)
    expect(isSafePublicHttpsUrl('http://cdn.example.com/portrait.png')).toBe(false)
    expect(isSafePublicHttpsUrl('https://localhost:8080/secret')).toBe(false)
    expect(isSafePublicHttpsUrl('https://127.0.0.1/secret')).toBe(false)
    expect(isSafePublicHttpsUrl('https://192.168.1.5/file.png')).toBe(false)
    expect(isSafePublicHttpsUrl('https://172.20.0.1/file.png')).toBe(false)
  })

  it('草稿可在本地实例化为独立角色，但未授权素材禁止直接导出公开模组包', () => {
    const dataRoot = path.join(tmpRoot, 'data')
    const exportRoot = path.join(tmpRoot, 'exports')

    const personalDraft = saveWorkshopDraft(
      {
        name: 'furina',
        displayName: '芙宁娜',
        mode: 'life',
        greeting: '欢迎来到沫芒宫！',
        examples: [{ user: '下午茶', assistant: '要配小蛋糕才行！' }],
        persona: {
          description: '枫丹大明星',
          personality: '戏剧化又细腻',
        },
        provenance: {
          kind: 'local-personal',
          license: '',
          credits: '',
        },
      },
      dataRoot,
    )

    // 本地自用创建角色不受阻拦
    const localRole = finalizeWorkshopDraftToRole(personalDraft.draftId, dataRoot)
    expect(localRole.id).toBe('furina')
    expect(localRole.mode).toBe('life')
    expect(fs.existsSync(path.join(localRole.rootPath, 'opengal.json'))).toBe(true)

    // 直接公开导出会被合规守卫拦截
    expect(validatePublishCompliance(personalDraft).allowed).toBe(false)
    expect(() => exportDraftAsModPack(personalDraft.draftId, exportRoot, dataRoot)).toThrow()

    // 切换为「仅发布人设与配方」并补全署名后，可安全导出不含侵权原始素材的模组包
    const recipeDraft = saveWorkshopDraft(
      {
        draftId: personalDraft.draftId,
        name: 'furina',
        displayName: '芙宁娜',
        mode: 'life',
        persona: personalDraft.persona,
        provenance: {
          kind: 'recipe-only',
          license: 'CC-BY-NC-4.0',
          credits: '二创人设配方',
        },
      },
      dataRoot,
    )
    const exported = exportDraftAsModPack(recipeDraft.draftId, exportRoot, dataRoot)
    expect(exported.recipeOnly).toBe(true)
    expect(fs.existsSync(path.join(exported.modPath, 'opengal.json'))).toBe(true)
    expect(fs.existsSync(path.join(exported.modPath, 'sprites', 'idle.svg'))).toBe(true)
  })

  it('参考音频样本草稿实例化后产出引擎无关的标准 referenceAudio/referenceText，且仅发配方时剥离音频二进制', () => {
    const dataRoot = path.join(tmpRoot, 'data')
    const exportRoot = path.join(tmpRoot, 'exports-voice-sample')

    const draft = saveWorkshopDraft(
      {
        name: 'robin',
        displayName: '知更鸟',
        language: 'zh',
        persona: { description: '歌者', personality: '温柔坚定' },
        voice: {
          mode: 'sample',
          referenceAudioRelPath: 'voice/reference.wav',
          referenceText: '愿歌声带你越过长夜。',
          language: 'zh',
        },
        provenance: {
          kind: 'recipe-only',
          license: 'CC-BY-NC-4.0',
          credits: '测试署名',
        },
      },
      dataRoot,
    )

    const draftVoiceFile = path.join(dataRoot, 'workshop', draft.draftId, 'voice', 'reference.wav')
    fs.writeFileSync(draftVoiceFile, Buffer.from('RIFF0000WAVEfmt '))

    const role = finalizeWorkshopDraftToRole(draft.draftId, dataRoot)
    expect(role.voice?.engine).toBeUndefined()
    expect(role.voice?.referenceAudio).toBe('voice/reference.wav')
    expect(role.voice?.referenceText).toBe('愿歌声带你越过长夜。')
    expect(role.voice?.referenceLanguage).toBe('zh')

    const loadedVoice = readRoleVoiceConfig(role)
    expect(loadedVoice?.referenceAudio).toBe('voice/reference.wav')
    expect(loadedVoice?.referenceText).toBe('愿歌声带你越过长夜。')
    expect(fs.existsSync(resolveRoleVoiceFile(role, 'voice/reference.wav'))).toBe(true)

    const exported = exportDraftAsModPack(draft.draftId, exportRoot, dataRoot)
    expect(exported.recipeOnly).toBe(true)
    expect(fs.existsSync(path.join(exported.modPath, 'voice', 'reference.wav'))).toBe(false)
    const manifest = JSON.parse(
      fs.readFileSync(path.join(exported.modPath, 'opengal.json'), 'utf-8'),
    ) as { voice?: Record<string, unknown> }
    expect(manifest.voice?.referenceAudio).toBeUndefined()
  })

  it('云端音色草稿实例化后写入标准 openai-tts 与 cloudVoice 字段', () => {
    const dataRoot = path.join(tmpRoot, 'data')

    const draft = saveWorkshopDraft(
      {
        name: 'stelle',
        displayName: '星',
        persona: { description: '开拓者', personality: '随性' },
        voice: {
          mode: 'cloud',
          cloudVoice: 'nova',
        },
      },
      dataRoot,
    )

    const role = finalizeWorkshopDraftToRole(draft.draftId, dataRoot)
    expect(role.voice?.engine).toBe('openai-tts')
    expect(role.voice?.cloudVoice).toBe('nova')
    expect(readRoleVoiceConfig(role)?.cloudVoice).toBe('nova')
  })

  it('兼容读取旧版含 fish 与 gpt-sovits 字段的存量草稿且不丢数据', () => {
    const dataRoot = path.join(tmpRoot, 'data')
    const legacyFishDir = path.join(dataRoot, 'workshop', 'draft-legacy-fish')
    fs.mkdirSync(legacyFishDir, { recursive: true })
    fs.writeFileSync(
      path.join(legacyFishDir, 'draft.json'),
      JSON.stringify({
        draftId: 'draft-legacy-fish',
        name: 'legacy_cloud',
        displayName: '旧云端草稿',
        color: '#3B82F6',
        language: 'zh',
        mode: 'agent',
        greeting: '',
        examples: [],
        persona: { description: '旧版测试', personality: '平静' },
        voice: { engine: 'fish', fishReferenceId: 'fish-voice-123' },
        provenance: { kind: 'local-personal', license: '', credits: '' },
        updatedAt: 1000,
      }),
      'utf-8',
    )

    const loadedFish = getWorkshopDraft('draft-legacy-fish', dataRoot)
    expect(loadedFish?.voice.mode).toBe('cloud')
    expect(loadedFish?.voice.cloudVoice).toBe('fish-voice-123')

    const legacyLocalDir = path.join(dataRoot, 'workshop', 'draft-legacy-local')
    fs.mkdirSync(legacyLocalDir, { recursive: true })
    fs.writeFileSync(
      path.join(legacyLocalDir, 'draft.json'),
      JSON.stringify({
        draftId: 'draft-legacy-local',
        name: 'legacy_local',
        displayName: '旧本地草稿',
        color: '#3B82F6',
        language: 'ja',
        mode: 'agent',
        greeting: '',
        examples: [],
        persona: { description: '旧版测试', personality: '平静' },
        voice: {
          engine: 'gpt-sovits',
          referenceAudioRelPath: 'voice/reference.wav',
          referenceText: 'おはよう',
          language: 'ja',
        },
        provenance: { kind: 'local-personal', license: '', credits: '' },
        updatedAt: 1000,
      }),
      'utf-8',
    )

    const loadedLocal = getWorkshopDraft('draft-legacy-local', dataRoot)
    expect(loadedLocal?.voice.mode).toBe('sample')
    expect(loadedLocal?.voice.referenceAudioRelPath).toBe('voice/reference.wav')
    expect(loadedLocal?.voice.referenceText).toBe('おはよう')
  })
})
