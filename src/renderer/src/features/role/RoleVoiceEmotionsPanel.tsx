import * as React from 'react'
import { Check, FolderPlus, Plus, Trash2, Volume2 } from 'lucide-react'
import type {
  RoleCardEntry,
  RoleOwnedAssetEntry,
  RoleVoiceConfig,
  RoleVoiceEmotionSample,
} from '@shared/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const COMMON_VOICE_EMOTIONS = ['happy', 'sad', 'angry', 'surprised', 'shy'] as const

export function RoleVoiceEmotionsPanel({
  role,
  onSaved,
}: {
  role: RoleCardEntry
  onSaved: () => void
}): React.JSX.Element {
  const [audioAssets, setAudioAssets] = React.useState<RoleOwnedAssetEntry[]>([])
  const [engine, setEngine] = React.useState(role.voice?.engine ?? '')
  const [referenceAudio, setReferenceAudio] = React.useState(role.voice?.referenceAudio ?? '')
  const [referenceText, setReferenceText] = React.useState(role.voice?.referenceText ?? '')
  const [referenceLanguage, setReferenceLanguage] = React.useState(
    role.voice?.referenceLanguage ?? role.language ?? 'ja',
  )
  const [outputLanguage, setOutputLanguage] = React.useState(
    role.voice?.outputLanguage ?? role.language ?? 'auto',
  )
  const [cloudVoice, setCloudVoice] = React.useState(role.voice?.cloudVoice ?? '')
  const [emotions, setEmotions] = React.useState<Record<string, RoleVoiceEmotionSample>>(
    () => ({ ...(role.voice?.emotions ?? {}) }),
  )
  const [newEmotionKey, setNewEmotionKey] = React.useState('')
  const [auditionText, setAuditionText] = React.useState(
    role.greeting ?? '你好，今天感觉怎么样？',
  )
  const [auditioningKey, setAuditioningKey] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [notice, setNotice] = React.useState('')
  const [error, setError] = React.useState('')

  const loadAudioAssets = React.useCallback(async () => {
    const res = await window.opengal.role.listAssets(role.id, 'audio')
    if (res.success && res.data) {
      setAudioAssets(res.data)
    }
  }, [role.id])

  React.useEffect(() => {
    void loadAudioAssets()
    void window.opengal.role.voiceConfig(role.id).then((res) => {
      if (!res.success || !res.data) return
      const cfg = res.data
      setEngine((prev) => prev || (typeof cfg.engine === 'string' ? cfg.engine : ''))
      setReferenceAudio(
        (prev) => prev || (typeof cfg.referenceAudio === 'string' ? cfg.referenceAudio : ''),
      )
      setReferenceText(
        (prev) => prev || (typeof cfg.referenceText === 'string' ? cfg.referenceText : ''),
      )
      setReferenceLanguage(
        (prev) => prev || (typeof cfg.referenceLanguage === 'string' ? cfg.referenceLanguage : 'ja'),
      )
      setOutputLanguage(
        (prev) => prev || (typeof cfg.outputLanguage === 'string' ? cfg.outputLanguage : 'auto'),
      )
    })
  }, [loadAudioAssets, role.id])

  function upsertEmotion(key: string, patch: Partial<RoleVoiceEmotionSample>): void {
    setEmotions((prev) => ({
      ...prev,
      [key]: { ...(prev[key] ?? {}), ...patch },
    }))
  }

  function removeEmotion(key: string): void {
    setEmotions((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  function addEmotionSlot(rawKey: string): void {
    const clean = rawKey.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
    if (!clean || emotions[clean]) return
    setEmotions((prev) => ({
      ...prev,
      [clean]: { referenceAudio: '', referenceText: '' },
    }))
    setNewEmotionKey('')
  }

  async function handleImportAudio(targetEmotion?: string): Promise<void> {
    setError('')
    const res = await window.opengal.role.importAsset(role.id, 'audio', 'voice/emotions')
    if (!res.success) {
      setError(res.error ?? '导入音频失败')
      return
    }
    if (!res.data) return
    await loadAudioAssets()
    if (targetEmotion) {
      upsertEmotion(targetEmotion, { referenceAudio: res.data.relPath })
    } else {
      setReferenceAudio(res.data.relPath)
    }
  }

  async function handleSave(): Promise<void> {
    setSaving(true)
    setError('')
    setNotice('')
    const payload: RoleVoiceConfig = {
      ...(role.voice ?? {}),
      ...(engine ? { engine } : {}),
      referenceAudio: referenceAudio.trim(),
      referenceText: referenceText.trim(),
      referenceLanguage: referenceLanguage.trim(),
      outputLanguage: outputLanguage.trim(),
      cloudVoice: cloudVoice.trim(),
      emotions,
    }
    const res = await window.opengal.role.saveCard(role.id, {
      persona: role.persona,
      voice: payload,
    })
    setSaving(false)
    if (!res.success) {
      setError(res.error ?? '保存情绪音色失败')
      return
    }
    setNotice('已保存角色情绪音色')
    onSaved()
  }

  async function handleAudition(emotion?: string): Promise<void> {
    const text = auditionText.trim()
    if (!text) return
    const key = emotion ?? '__default__'
    setAuditioningKey(key)
    setError('')
    try {
      const res = await window.opengal.tts.speak({
        text,
        roleCardId: role.id,
        ...(emotion ? { emotion } : {}),
      })
      if (!res.success || !res.data || res.data.skipped || res.data.audio.byteLength === 0) {
        setError(res.error ?? '试听失败，请确认语音服务已开启')
        return
      }
      const blobUrl = URL.createObjectURL(
        new Blob([res.data.audio.slice().buffer], { type: res.data.mimeType || 'audio/wav' }),
      )
      const audio = new Audio(blobUrl)
      audio.onended = () => URL.revokeObjectURL(blobUrl)
      audio.onerror = () => URL.revokeObjectURL(blobUrl)
      await audio.play()
    } catch (err) {
      setError(err instanceof Error ? err.message : '试听播放失败')
    } finally {
      setAuditioningKey(null)
    }
  }

  const emotionEntries = Object.entries(emotions)

  return (
    <div className="space-y-4 rounded-lg border bg-muted/20 p-4">
      <div className="space-y-1">
        <div className="text-xs font-medium">角色音色与多情绪样本</div>
        <p className="text-xs text-muted-foreground">
          角色说话时会按当前句子的情绪自动切换对应参考音频样本；未单独配置的情绪自动使用默认样本。
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-xs">
          <span className="text-muted-foreground">语音方案</span>
          <select
            value={engine}
            onChange={(e) => setEngine(e.target.value)}
            className="h-8 w-full rounded-md border bg-background px-2 text-xs"
          >
            <option value="">跟随全局设置</option>
            <option value="genie">Genie 本地模型</option>
            <option value="gpt-sovits">GPT-SoVITS 本地模型</option>
            <option value="openai-tts">云端语音</option>
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="text-muted-foreground">样本语种</span>
          <select
            value={referenceLanguage}
            onChange={(e) => setReferenceLanguage(e.target.value)}
            className="h-8 w-full rounded-md border bg-background px-2 text-xs"
          >
            <option value="ja">日语 (ja)</option>
            <option value="zh">中文 (zh)</option>
            <option value="en">英语 (en)</option>
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="text-muted-foreground">合成语种</span>
          <select
            value={outputLanguage}
            onChange={(e) => setOutputLanguage(e.target.value)}
            className="h-8 w-full rounded-md border bg-background px-2 text-xs"
          >
            <option value="auto">自动识别 (auto)</option>
            <option value="ja">日语 (ja)</option>
            <option value="zh">中文 (zh)</option>
            <option value="en">英语 (en)</option>
          </select>
        </label>
      </div>

      {engine === 'openai-tts' ? (
        <label className="block space-y-1 text-xs">
          <span className="text-muted-foreground">云端音色名称 (选填，如 nova / alloy)</span>
          <Input
            value={cloudVoice}
            onChange={(e) => setCloudVoice(e.target.value)}
            placeholder="留空则使用全局云端默认音色"
            className="h-8 text-xs"
          />
        </label>
      ) : null}

      <div className="space-y-2 rounded-md border bg-background p-3">
        <div className="text-xs font-medium">默认平静样本 (neutral 回退基准)</div>
        <div className="flex gap-2">
          <select
            value={referenceAudio}
            onChange={(e) => setReferenceAudio(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
          >
            <option value="">选择角色目录内的音频样本...</option>
            {audioAssets.map((item) => (
              <option key={item.relPath} value={item.relPath}>
                {item.relPath}
              </option>
            ))}
          </select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 text-xs"
            onClick={() => void handleImportAudio()}
          >
            <FolderPlus className="size-3.5" />
            导入样本
          </Button>
        </div>
        <Input
          value={referenceText}
          onChange={(e) => setReferenceText(e.target.value)}
          placeholder="填写该默认参考音频对应的台词原文"
          className="h-8 text-xs"
        />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium">分情绪参考样本 ({emotionEntries.length})</span>
          <div className="flex flex-wrap gap-1">
            {COMMON_VOICE_EMOTIONS.filter((e) => !emotions[e]).map((emo) => (
              <button
                key={emo}
                type="button"
                onClick={() => addEmotionSlot(emo)}
                className="rounded border bg-background px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
              >
                + {emo}
              </button>
            ))}
          </div>
        </div>

        {emotionEntries.length > 0 ? (
          <div className="space-y-2">
            {emotionEntries.map(([emo, sample]) => (
              <div key={emo} className="space-y-2 rounded-md border bg-background p-3">
                <div className="flex items-center justify-between">
                  <span className="rounded bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                    {emo}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      disabled={auditioningKey !== null}
                      onClick={() => void handleAudition(emo)}
                    >
                      <Volume2 className="size-3" />
                      {auditioningKey === emo ? '合成中...' : '试听已存效果'}
                    </Button>
                    <button
                      type="button"
                      onClick={() => removeEmotion(emo)}
                      className="inline-flex items-center gap-1 text-xs text-destructive hover:underline"
                    >
                      <Trash2 className="size-3" />
                      移除
                    </button>
                  </div>
                </div>
                <div className="flex gap-2">
                  <select
                    value={sample.referenceAudio ?? ''}
                    onChange={(e) => upsertEmotion(emo, { referenceAudio: e.target.value })}
                    className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="">选择 {emo} 情绪参考音频...</option>
                    {audioAssets.map((item) => (
                      <option key={item.relPath} value={item.relPath}>
                        {item.relPath}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 shrink-0 text-xs"
                    onClick={() => void handleImportAudio(emo)}
                  >
                    <FolderPlus className="size-3.5" />
                    导入
                  </Button>
                </div>
                <Input
                  value={sample.referenceText ?? ''}
                  onChange={(e) => upsertEmotion(emo, { referenceText: e.target.value })}
                  placeholder={`填写 ${emo} 样本对应的台词原文`}
                  className="h-8 text-xs"
                />
                {engine === 'openai-tts' ? (
                  <Input
                    value={sample.cloudStyle ?? ''}
                    onChange={(e) => upsertEmotion(emo, { cloudStyle: e.target.value })}
                    placeholder="云端语气提示 (选填，如 Cheerful and warm)"
                    className="h-8 text-xs"
                  />
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            尚未添加分情绪样本，点击上方情绪按钮即可为不同语气绑定独立样本。
          </p>
        )}

        <div className="flex gap-1.5 pt-1">
          <Input
            value={newEmotionKey}
            onChange={(e) => setNewEmotionKey(e.target.value)}
            placeholder="自定义情绪标签名 (英文小写，如 calm)"
            className="h-7 text-xs"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 shrink-0 text-xs"
            onClick={() => addEmotionSlot(newEmotionKey)}
          >
            <Plus className="size-3.5" />
            添加情绪
          </Button>
        </div>
      </div>

      <div className="space-y-2 border-t pt-3">
        <div className="flex gap-2">
          <Input
            value={auditionText}
            onChange={(e) => setAuditionText(e.target.value)}
            placeholder="输入一句台词用于试听保存后的声音"
            className="h-8 flex-1 text-xs"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 text-xs"
            disabled={auditioningKey !== null}
            onClick={() => void handleAudition()}
          >
            <Volume2 className="size-3.5" />
            {auditioningKey === '__default__' ? '合成中...' : '试听默认语气'}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={saving}
            onClick={() => void handleSave()}
          >
            <Check className="size-3.5" />
            {saving ? '保存中...' : '保存情绪音色'}
          </Button>
          {notice ? <span className="text-xs text-emerald-500">{notice}</span> : null}
          {error ? <span className="text-xs text-destructive">{error}</span> : null}
        </div>
      </div>
    </div>
  )
}
