import * as React from 'react'
import { ExternalLink, ImagePlus, Layers, Mic } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { RoleAvatarRegion, RoleCardEntry } from '@shared/types'
import { AvatarCropper } from './AvatarCropper'
import { LayeredSpriteCalibrator } from './LayeredSpriteCalibrator'
import { RoleAvatar } from './RoleAvatar'
import { RoleVoiceEmotionsPanel } from './RoleVoiceEmotionsPanel'
import { useRoleStore } from '@/features/role/roleStore'

function modeLabel(mode: RoleCardEntry['performance']['mode']): string {
  if (mode === 'none') return '纯文字人设（无立绘）'
  if (mode === 'live2d') return 'Live2D 模型'
  if (mode === 'spine') return 'Spine 骨骼立绘'
  if (mode === 'layered-sprite') return '差分叠层立绘'
  if (mode === 'sprite') return '整图立绘'
  return '自动选择'
}

function engineLabel(engine?: string): string {
  if (engine === 'genie') return 'Genie 本地语音'
  if (engine === 'gpt-sovits') return 'GPT-SoVITS 本地语音'
  if (engine === 'openai-tts') return '云端语音'
  return '未配置'
}

function Section({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="space-y-3 border-b border-border/50 pb-6 last:border-b-0 last:pb-0">
      <div className="space-y-1">
        <h2 className="text-sm font-medium">{title}</h2>
        <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  )
}

export function AppearancePanel({
  role,
  avatarSrc,
  onRequestAvatarSrc,
  onAvatarSaved,
  onOpenDisplaySettings,
  onOpenTtsSettings,
  onOpenModelSettings,
}: {
  role: RoleCardEntry
  avatarSrc?: string | null
  onRequestAvatarSrc?: () => void
  onAvatarSaved?: () => void
  onOpenDisplaySettings: () => void
  onOpenTtsSettings: () => void
  onOpenModelSettings: () => void
}): React.JSX.Element {
  const outfits = role.outfitEntries ?? []
  const setOutfit = useRoleStore((state) => state.setOutfit)
  const currentId = role.activeOutfitId ?? role.performance.defaultOutfit ?? ''
  const [editingAvatar, setEditingAvatar] = React.useState(false)
  const [showLayeredEditor, setShowLayeredEditor] = React.useState(
    role.performance.mode === 'layered-sprite',
  )
  const [showVoiceEditor, setShowVoiceEditor] = React.useState(false)
  const [avatarError, setAvatarError] = React.useState('')
  const [savingAvatar, setSavingAvatar] = React.useState(false)
  const sprite =
    role.layeredSpriteFrames?.baseUrl ?? role.spriteFrames?.idle ?? role.avatarFileUrl
  const source = sprite ?? avatarSrc
  React.useEffect(() => { if (source && editingAvatar === false) setAvatarError('') }, [source, editingAvatar])

  function startAvatarEdit(): void {
    setAvatarError('')
    if (!source) onRequestAvatarSrc?.()
    setEditingAvatar(true)
  }

  async function saveAvatar(region: RoleAvatarRegion): Promise<void> {
    setSavingAvatar(true)
    setAvatarError('')
    const res = await window.opengal.role.saveCard(role.id, { persona: role.persona, avatar: region })
    setSavingAvatar(false)
    if (!res.success) { setAvatarError(res.error ?? '头像保存失败，请重试'); return }
    setEditingAvatar(false)
    onAvatarSaved?.()
  }

  return (
    <div className="space-y-5">
      <Section title="头像" description="在导航栏、列表与对话中展示的角色头像。">
        <div className="flex items-center gap-3">
          <RoleAvatar src={source} region={role.performance.avatar} label={role.displayName ?? role.name} className="size-14 bg-secondary text-base font-medium text-foreground" />
          <Button type="button" variant="outline" size="sm" onClick={startAvatarEdit}>
            <ImagePlus className="size-3.5" />设置头像区域
          </Button>
        </div>
        {editingAvatar ? source ? (
          <AvatarCropper key={`${role.id}:${source.slice(0, 80)}`} src={source} initial={role.performance.avatar} onSave={(region) => void saveAvatar(region)} onCancel={() => setEditingAvatar(false)} saving={savingAvatar} />
        ) : <p className="text-xs text-muted-foreground">正在准备角色画面，请稍候。</p> : null}
        {avatarError ? <p role="alert" className="text-xs text-destructive">{avatarError}</p> : null}
      </Section>
      <Section title="外观" description="这个角色当前使用的外观、可切换的服装以及差分表情立绘校准。">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-muted-foreground">
              当前形象：{modeLabel(role.performance.mode)}
              {role.staticCapabilities?.expressions?.length
                ? ` · 可用表情 ${role.staticCapabilities.expressions.length} 种`
                : ''}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowLayeredEditor((v) => !v)}
            >
              <Layers className="size-3.5" />
              {showLayeredEditor ? '收起差分立绘校准' : '配置差分叠层立绘'}
            </Button>
          </div>
          {outfits.length > 1 ? (
            <div className="flex flex-wrap gap-2">
              {outfits.map((outfit) => (
                <Button
                  key={outfit.id}
                  type="button"
                  size="sm"
                  variant={outfit.id === currentId ? 'default' : 'outline'}
                  onClick={() => setOutfit(role.id, outfit.id)}
                >
                  {outfit.name}
                </Button>
              ))}
            </div>
          ) : null}
          {showLayeredEditor ? (
            <LayeredSpriteCalibrator
              key={`${role.id}:layered`}
              role={role}
              onSaved={() => onAvatarSaved?.()}
            />
          ) : null}
        </div>
      </Section>

      <Section title="显示" description="人物缩放和位置只作用于当前对话角色。">
        <Button type="button" variant="outline" size="sm" onClick={onOpenDisplaySettings}>
          打开显示设置
          <ExternalLink className="size-3.5" />
        </Button>
      </Section>

      <Section title="语音" description="配置角色专属音色与不同情绪下的参考音频样本。">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm">
              {engineLabel(role.voice?.engine)}
              {role.staticCapabilities?.voiceEmotions?.length
                ? ` · 已配 ${role.staticCapabilities.voiceEmotions.length} 种情绪样本`
                : ''}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowVoiceEditor((v) => !v)}
            >
              <Mic className="size-3.5" />
              {showVoiceEditor ? '收起情绪样本编辑' : '编辑多情绪音色'}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onOpenTtsSettings}>
              全局语音服务设置
              <ExternalLink className="size-3.5" />
            </Button>
          </div>
          {showVoiceEditor ? (
            <RoleVoiceEmotionsPanel
              key={`${role.id}:voice`}
              role={role}
              onSaved={() => onAvatarSaved?.()}
            />
          ) : null}
        </div>
      </Section>

      <Section title="模型" description="角色可以单独指定对话模型；没有指定时跟随全局模型。">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm">
            {role.llm?.modelName ?? role.llm?.provider ?? '跟随全局模型'}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={onOpenModelSettings}>
            打开模型设置
            <ExternalLink className="size-3.5" />
          </Button>
        </div>
      </Section>
    </div>
  )
}
