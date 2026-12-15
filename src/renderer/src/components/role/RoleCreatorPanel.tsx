import * as React from 'react'
import { ChevronDown, ChevronRight, FolderPlus, Plus, Store } from 'lucide-react'
import type { RoleCardEntry, RoleMode } from '@shared/types'
import { RoleAvatar } from '@/components/role/RoleAvatar'
import { MainHeader } from '@/components/shell/MainHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useRoleStore } from '@/features/role/roleStore'

interface Props {
  reserveWindowControls?: boolean
  onBack?: () => void
  onRoleCreated: (role: RoleCardEntry) => void
  onOpenWorkshop: () => void
  onOpenMarket: () => void
}

const APPEARANCE_LABELS: Record<string, string> = {
  live2d: 'Live2D',
  spine: 'Spine 动态',
  'layered-sprite': '差分立绘',
  sprite: '立绘',
  none: '纯文字',
  auto: '自适应外观',
}

export function RoleCreatorPanel({
  reserveWindowControls = true,
  onBack,
  onRoleCreated,
  onOpenWorkshop,
  onOpenMarket,
}: Props): React.JSX.Element {
  const [templates, setTemplates] = React.useState<RoleCardEntry[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState('')

  const [selectedTemplateId, setSelectedTemplateId] = React.useState<string | null>(null)
  const [instanceName, setInstanceName] = React.useState('')
  const [instanceMode, setInstanceMode] = React.useState<RoleMode>('agent')
  const [creatingFromTpl, setCreatingFromTpl] = React.useState(false)

  // 手写创建折叠在底部高级区，引导普通用户直接选用现成角色卡或前往市场下载
  const [manualOpen, setManualOpen] = React.useState(false)
  const [blankName, setBlankName] = React.useState('')
  const [blankLanguage, setBlankLanguage] = React.useState('zh')
  const [blankMode, setBlankMode] = React.useState<RoleMode>('agent')
  const [blankGreeting, setBlankGreeting] = React.useState('')
  const [blankDescription, setBlankDescription] = React.useState('')
  const [blankPersonality, setBlankPersonality] = React.useState('')
  const [creatingBlank, setCreatingBlank] = React.useState(false)

  const loadSources = React.useCallback(async () => {
    setLoading(true)
    setError('')
    const tplRes = await window.opengal.role.templates()
    if (tplRes.success && tplRes.data) {
      setTemplates(tplRes.data)
      setSelectedTemplateId((prev) => prev ?? tplRes.data?.[0]?.id ?? null)
    } else {
      setError(tplRes.error ?? '加载已下载的角色卡失败')
    }
    setLoading(false)
  }, [])

  React.useEffect(() => {
    void loadSources()
  }, [loadSources])

  const selectedTemplate = templates.find((t) => t.id === selectedTemplateId) ?? null

  async function handleCreateFromTemplate(): Promise<void> {
    if (!selectedTemplate) return
    setCreatingFromTpl(true)
    setError('')
    try {
      const res = await window.opengal.role.createCopy(
        selectedTemplate.id,
        instanceName.trim() || undefined,
        instanceMode,
      )
      if (!res.success || !res.data) {
        setError(res.error ?? '唤醒角色失败')
        return
      }
      await useRoleStore.getState().loadRoles(res.data.id)
      setInstanceName('')
      onRoleCreated(res.data)
    } finally {
      setCreatingFromTpl(false)
    }
  }

  async function handleCreateBlank(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!blankName.trim() || !blankDescription.trim() || !blankPersonality.trim()) return
    setCreatingBlank(true)
    setError('')
    try {
      const res = await window.opengal.role.createBlank({
        name: blankName.trim(),
        displayName: blankName.trim(),
        language: blankLanguage.trim() || 'zh',
        mode: blankMode,
        greeting: blankGreeting.trim() || undefined,
        persona: {
          description: blankDescription.trim(),
          personality: blankPersonality.trim(),
        },
      })
      if (!res.success || !res.data) {
        setError(res.error ?? '创建角色失败')
        return
      }
      await useRoleStore.getState().loadRoles(res.data.id)
      onRoleCreated(res.data)
    } finally {
      setCreatingBlank(false)
    }
  }

  return (
    <div className="flex h-full min-w-0 flex-col bg-background">
      <MainHeader
        reserveWindowControls={reserveWindowControls}
        actions={
          <div className="flex items-center gap-1.5">
            <Button type="button" variant="default" size="sm" onClick={onOpenMarket} className="h-7 px-2.5 text-xs">
              <Store className="size-3.5" />
              浏览角色市场
            </Button>
            {onBack ? (
              <Button type="button" variant="ghost" size="sm" onClick={onBack} className="h-7 px-2 text-xs">
                返回
              </Button>
            ) : null}
          </div>
        }
      >
        <h1 className="truncate text-sm font-semibold">添加角色</h1>
      </MainHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[840px] flex-col gap-6 px-6 py-6">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand/25 bg-brand/5 px-5 py-4">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">从社区市场挑选现成角色卡</div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                社区角色卡已配好人设、说话语气、立绘外观与音色样本。下载后确认创建，所有对话、记忆和语音都会独立保存在该角色自己的文件夹中。
              </p>
            </div>
            <Button type="button" size="sm" onClick={onOpenMarket}>
              <Store className="size-3.5" />
              前往模组市场
            </Button>
          </div>

          {error ? (
            <div role="alert" className="rounded-lg border border-destructive/40 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          ) : null}

          <section className="flex flex-col gap-4">
            <div className="flex items-baseline justify-between">
              <h2 className="text-sm font-semibold">本地已下载的角色卡</h2>
              <span className="text-xs text-muted-foreground tabular-nums">
                共 {templates.length} 张可用角色卡
              </span>
            </div>

            {loading ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="h-24 rounded-lg border bg-card/60" />
                <div className="h-24 rounded-lg border bg-card/60" />
              </div>
            ) : templates.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed bg-card/50 px-4 py-10 text-center">
                <p className="text-sm font-medium">本地还没有下载任何角色卡</p>
                <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
                  前往模组市场下载喜欢的角色卡放入 mods 目录，即可在此一键唤醒陪伴。
                </p>
                <Button type="button" size="sm" onClick={onOpenMarket}>
                  <Store className="size-3.5" />
                  去市场找一个角色
                </Button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {templates.map((tpl) => {
                    const selected = tpl.id === selectedTemplateId
                    const title = tpl.displayName ?? tpl.name
                    const avatarSrc =
                      tpl.avatarFileUrl ??
                      tpl.spriteFrames?.idle ??
                      tpl.layeredSpriteFrames?.baseUrl ??
                      null
                    const appearanceTag = APPEARANCE_LABELS[tpl.performance.mode] ?? tpl.performance.mode
                    const hasVoice = Boolean(tpl.voice && tpl.voice.engine !== 'none')
                    const voiceEmotionCount = tpl.staticCapabilities?.voiceEmotions.length ?? 0

                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => setSelectedTemplateId(tpl.id)}
                        className={cn(
                          'flex items-start gap-3 rounded-lg border p-3.5 text-left transition-colors',
                          selected ? 'border-brand bg-brand/10' : 'bg-card hover:bg-accent/50',
                        )}
                      >
                        <RoleAvatar
                          src={avatarSrc}
                          region={tpl.performance.avatar}
                          label={title}
                          className="mt-0.5 size-11 shrink-0 rounded-lg border text-sm font-semibold"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-medium">{title}</span>
                            {tpl.language ? (
                              <span className="shrink-0 rounded border px-1.5 py-0.5 text-xs text-muted-foreground">
                                {tpl.language}
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                              {appearanceTag}
                            </span>
                            {hasVoice ? (
                              <span className="rounded bg-brand/15 px-1.5 py-0.5 text-[11px] text-brand">
                                {voiceEmotionCount > 0 ? `多情绪语音(${voiceEmotionCount})` : '含语音'}
                              </span>
                            ) : (
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                                纯文字回应
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                            {tpl.describe?.summary ?? tpl.persona.description}
                          </p>
                        </div>
                      </button>
                    )
                  })}
                </div>

                {selectedTemplate ? (
                  <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4">
                    <div className="min-w-[200px] flex-1">
                      <label className="mb-1.5 block text-xs font-medium">角色称呼（留空沿用角色原名）</label>
                      <Input
                        value={instanceName}
                        onChange={(e) => setInstanceName(e.target.value)}
                        placeholder={selectedTemplate.displayName ?? selectedTemplate.name}
                      />
                    </div>
                    <div>
                      <span className="mb-1.5 block text-xs font-medium">陪伴模式</span>
                      <div className="flex rounded-md border bg-background p-0.5">
                        <button
                          type="button"
                          onClick={() => setInstanceMode('agent')}
                          className={cn(
                            'rounded px-3 py-1 text-xs font-medium transition-colors',
                            instanceMode === 'agent'
                              ? 'bg-brand text-brand-foreground'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          Agent 伴随
                        </button>
                        <button
                          type="button"
                          onClick={() => setInstanceMode('life')}
                          className={cn(
                            'rounded px-3 py-1 text-xs font-medium transition-colors',
                            instanceMode === 'life'
                              ? 'bg-brand text-brand-foreground'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          Life 自主生活
                        </button>
                      </div>
                    </div>
                    <Button
                      type="button"
                      disabled={creatingFromTpl}
                      onClick={() => void handleCreateFromTemplate()}
                    >
                      <Plus className="size-4" />
                      {creatingFromTpl ? '正在创建...' : '确认创建角色'}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </section>

          <section className="border-t pt-4">
            <button
              type="button"
              onClick={() => setManualOpen((v) => !v)}
              aria-expanded={manualOpen}
              className="flex w-full items-center justify-between rounded-md py-1.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              <span className="flex items-center gap-1.5 font-medium">
                {manualOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                高级：没有现成角色卡？从空白手写创建或打开创作者工坊
              </span>
              <span className="text-[11px]">仅推荐模组创作者使用</span>
            </button>

            {manualOpen ? (
              <div className="mt-3 flex flex-col gap-4 rounded-lg border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                  <p className="text-xs text-muted-foreground">
                    若需要打包完整的立绘、音色样本并发布到市场，建议使用模组工坊可视化装配。
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={onOpenWorkshop}>
                    <FolderPlus className="size-3.5" />
                    打开模组工坊
                  </Button>
                </div>

                <form onSubmit={(e) => void handleCreateBlank(e)} className="flex flex-col gap-3.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium">角色名字</label>
                      <Input
                        required
                        value={blankName}
                        onChange={(e) => setBlankName(e.target.value)}
                        placeholder="如：丛雨"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium">说话语种</label>
                      <Input
                        value={blankLanguage}
                        onChange={(e) => setBlankLanguage(e.target.value)}
                        placeholder="zh / ja / en"
                      />
                    </div>
                    <div>
                      <span className="mb-1.5 block text-xs font-medium">陪伴模式</span>
                      <div className="flex h-9 items-center rounded-md border bg-background p-0.5">
                        <button
                          type="button"
                          onClick={() => setBlankMode('agent')}
                          className={cn(
                            'flex-1 rounded py-1 text-xs font-medium transition-colors',
                            blankMode === 'agent'
                              ? 'bg-brand text-brand-foreground'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          Agent
                        </button>
                        <button
                          type="button"
                          onClick={() => setBlankMode('life')}
                          className={cn(
                            'flex-1 rounded py-1 text-xs font-medium transition-colors',
                            blankMode === 'life'
                              ? 'bg-brand text-brand-foreground'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          Life
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium">身份与背景设定</label>
                    <Textarea
                      required
                      rows={3}
                      value={blankDescription}
                      onChange={(e) => setBlankDescription(e.target.value)}
                      placeholder="简述角色的来历、身份以及与你的日常关系"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium">性格与说话方式</label>
                    <Textarea
                      required
                      rows={2}
                      value={blankPersonality}
                      onChange={(e) => setBlankPersonality(e.target.value)}
                      placeholder="简述角色的性格特点、口吻习惯"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium">初次见面开场白（可选）</label>
                    <Input
                      value={blankGreeting}
                      onChange={(e) => setBlankGreeting(e.target.value)}
                      placeholder="第一次唤醒时角色对你说的第一句话"
                    />
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      variant="outline"
                      disabled={
                        creatingBlank ||
                        !blankName.trim() ||
                        !blankDescription.trim() ||
                        !blankPersonality.trim()
                      }
                    >
                      <Plus className="size-4" />
                      {creatingBlank ? '创建中...' : '从空白创建'}
                    </Button>
                  </div>
                </form>
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  )
}
