import * as React from 'react'
import type { AppConfig } from '@shared/types'
import { languageCode } from '@shared/dialogue/subtitles'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { applySubtitleConfig, useSubtitleStore } from '@/features/speech/subtitles'

export function SubtitleSettings({ config, onSave }: {
  config: AppConfig | null
  onSave: (patch: Partial<AppConfig>) => Promise<void>
}) {
  const preferences = useSubtitleStore((s) => s.preferences)
  const systemLocale = useSubtitleStore((s) => s.systemLocale)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [target, setTarget] = React.useState(preferences.targetLanguage)

  React.useEffect(() => {
    if (config) applySubtitleConfig(config)
  }, [config])

  React.useEffect(() => {
    setTarget(preferences.targetLanguage)
  }, [preferences.targetLanguage])

  async function save(mode: typeof preferences.mode, targetLanguage: string): Promise<void> {
    if (targetLanguage !== 'system' && !languageCode(targetLanguage)) {
      setError('请输入有效的语言代码，例如 zh-CN、en、ja')
      return
    }
    setBusy(true)
    setError('')
    try {
      await onSave({ subtitles: { mode, targetLanguage } })
      if (config) applySubtitleConfig({ ...config, subtitles: { mode, targetLanguage } })
    } catch {
      setError('字幕设置保存失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4 border-t border-border/50 pt-5">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">字幕语言</h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          角色按角色卡语言说话。翻译使用副手模型（未配置时使用主模型），会产生额外 API 用量，不等待译文才开口。
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">显示方式</label>
          <Select
            value={preferences.mode}
            disabled={busy}
            onValueChange={(value) => void save(value as typeof preferences.mode, preferences.targetLanguage)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off">关闭翻译（显示原文）</SelectItem>
              <SelectItem value="translated">仅译文</SelectItem>
              <SelectItem value="bilingual">原文 + 译文</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">翻译目标</label>
          <div className="flex items-center gap-2">
            <Input
              aria-label="字幕目标语言"
              value={target}
              disabled={busy}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="system / zh-CN / en / ja"
            />
            <Button type="button" size="sm" disabled={busy} onClick={() => void save(preferences.mode, target.trim())}>
              保存
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void save(preferences.mode, 'system')}
            >
              跟随系统
            </Button>
          </div>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        system 表示跟随系统（{systemLocale}）；也可输入 zh-CN、en、ja 等语言代码。译文尚未返回或失败时显示原文。
      </p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
