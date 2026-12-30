import * as React from 'react'
import {
  EyeOff,
  FolderOpen,
  Globe,
  Monitor,
  Play,
  Plus,
  RotateCcw,
  Shield,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react'
import { DEFAULT_WITNESS_CONFIG } from '@shared/app/config'
import { getErrorMessage } from '@shared/app/errors'
import {
  clearRolePermissionOverrides,
  countRolePermissionOverrides,
  createDefaultPermissionsConfig,
  patchRolePermissionOverride,
  resolveRolePermissions,
  type PermissionsConfig,
  type RolePermissionKey,
} from '@shared/app/permissions'
import type { AppConfig } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useRoleStore } from '@/features/role/roleStore'
import { cn } from '@/lib/utils'
import { WitnessSettings } from './WitnessSettings'

export interface PermissionsSettingsProps {
  config: AppConfig | null
  initialRoleId?: string | null
  onOpenPluginsTab?: () => void
  onSave: (next: Partial<AppConfig>) => Promise<void>
}

interface PermissionMetaItem {
  key: RolePermissionKey
  title: string
  description: string
  requiresVision?: boolean
  isPluginsGate?: boolean
}

const PERMISSION_GROUPS: ReadonlyArray<{
  id: string
  title: string
  icon: React.ComponentType<{ className?: string }>
  items: readonly PermissionMetaItem[]
}> = [
  {
    id: 'screen',
    title: '屏幕与桌面感知',
    icon: Monitor,
    items: [
      {
        key: 'screenCapture',
        title: '按需查看屏幕',
        description: '对话中提到屏幕内容或让你帮忙查看时，角色可实时截取当前画面。',
        requiresVision: true,
      },
      {
        key: 'screenWatch',
        title: '后台屏幕动静感知',
        description: '角色在自主生活模式下可察觉画面变化并主动浏览屏幕；关闭时不后台采集。',
        requiresVision: true,
      },
      {
        key: 'witness',
        title: '陪伴见证记录',
        description: '角色醒着时定期记录屏幕上的重要瞬间，日后聊起可回想当时的内容与画面。',
        requiresVision: true,
      },
      {
        key: 'foregroundWindow',
        title: '前台应用感知',
        description: '向角色提供当前前台程序名称与全屏状态，全屏游戏时自动减少打扰。',
      },
    ],
  },
  {
    id: 'local-net',
    title: '本机与网络工具',
    icon: Globe,
    items: [
      {
        key: 'fileSearch',
        title: '本地文件名检索',
        description: '允许在桌面、文档、下载及下方附加目录中按文件名查找文件，不打开文件内容。',
      },
      {
        key: 'webAccess',
        title: '联网搜索与网页读取',
        description: '允许在对话或自主生活时检索公开网页信息并浏览网页正文。',
      },
    ],
  },
  {
    id: 'role-ext',
    title: '角色与扩展工具',
    icon: Wrench,
    items: [
      {
        key: 'roleActions',
        title: '记忆回溯与舞台表现',
        description: '允许翻阅过往聊天记忆、回想已记录的见证画面，以及自行切换装扮与动作。',
      },
      {
        key: 'mcpPlugins',
        title: '扩展插件工具',
        description: '允许调用已在扩展插件页启用的第三方工具。',
        isPluginsGate: true,
      },
    ],
  },
]

function GlobalSwitch({
  on,
  disabled,
  onToggle,
  label,
}: {
  on: boolean
  disabled?: boolean
  onToggle: (next: boolean) => void
  label: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onToggle(!on)}
      className={cn(
        'relative h-5 w-9 shrink-0 rounded-full border transition-colors disabled:opacity-50',
        on ? 'border-primary bg-primary' : 'border-input bg-secondary hover:bg-accent',
      )}
    >
      <span
        className={cn(
          'absolute top-[1px] size-4 rounded-full transition-all',
          on ? 'left-[17px] bg-primary-foreground' : 'left-[1px] bg-foreground',
        )}
      />
    </button>
  )
}

function RoleOverrideSegmented({
  overrideValue,
  defaultValue,
  disabled,
  onChange,
}: {
  overrideValue: boolean | undefined
  defaultValue: boolean
  disabled?: boolean
  onChange: (next: boolean | 'inherit') => void
}): React.JSX.Element {
  const mode: 'inherit' | 'allow' | 'deny' =
    overrideValue === undefined ? 'inherit' : overrideValue ? 'allow' : 'deny'

  return (
    <div className="inline-flex shrink-0 items-center rounded-md border border-border bg-secondary/60 p-0.5 text-xs">
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange('inherit')}
        className={cn(
          'rounded-[5px] px-2 py-1 transition-colors',
          mode === 'inherit'
            ? 'bg-background font-medium text-foreground shadow-surface'
            : 'text-muted-foreground hover:text-foreground',
        )}
      >
        跟随（{defaultValue ? '开' : '关'}）
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(true)}
        className={cn(
          'rounded-[5px] px-2 py-1 transition-colors',
          mode === 'allow'
            ? 'bg-primary font-medium text-primary-foreground'
            : 'text-muted-foreground hover:text-foreground',
        )}
      >
        允许
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(false)}
        className={cn(
          'rounded-[5px] px-2 py-1 transition-colors',
          mode === 'deny'
            ? 'bg-background font-medium text-foreground shadow-surface'
            : 'text-muted-foreground hover:text-foreground',
        )}
      >
        禁止
      </button>
    </div>
  )
}

export function PermissionsSettings({
  config,
  initialRoleId,
  onOpenPluginsTab,
  onSave,
}: PermissionsSettingsProps): React.JSX.Element {
  const roles = useRoleStore((s) => s.list)
  const [targetScope, setTargetScope] = React.useState<string>(() =>
    initialRoleId && initialRoleId.trim() ? initialRoleId.trim() : 'global',
  )
  const [provider, setProvider] = React.useState<'local' | 'bing' | 'tavily'>(
    config?.tools.webSearch.provider === 'bing'
      ? 'local'
      : (config?.tools.webSearch.provider ?? 'local'),
  )
  const [tavilyKey, setTavilyKey] = React.useState(config?.tools.webSearch.tavilyKey ?? '')
  const [fileDirs, setFileDirs] = React.useState<string[]>(config?.tools.fileSearchDirs ?? [])
  const [newDir, setNewDir] = React.useState('')
  const [excludeKeywords, setExcludeKeywords] = React.useState<string[]>(
    config?.witness.excludeKeywords ?? DEFAULT_WITNESS_CONFIG.excludeKeywords,
  )
  const [newKeyword, setNewKeyword] = React.useState('')
  const [probingVision, setProbingVision] = React.useState(false)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [errorText, setErrorText] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (initialRoleId && initialRoleId.trim()) {
      setTargetScope(initialRoleId.trim())
    }
  }, [initialRoleId])

  React.useEffect(() => {
    if (!config) return
    setProvider(
      config.tools.webSearch.provider === 'bing' ? 'local' : config.tools.webSearch.provider,
    )
    setTavilyKey(config.tools.webSearch.tavilyKey)
    setFileDirs(config.tools.fileSearchDirs)
    setExcludeKeywords(config.witness.excludeKeywords)
  }, [config])

  const permissions: PermissionsConfig = React.useMemo(
    () => config?.permissions ?? createDefaultPermissionsConfig(),
    [config?.permissions],
  )

  const selectedRoleId = targetScope === 'global' ? null : targetScope
  const selectedRole = selectedRoleId
    ? roles.find((item) => item.id === selectedRoleId) ?? null
    : null
  const selectedRoleOverrideCount = selectedRoleId
    ? countRolePermissionOverrides(permissions, selectedRoleId)
    : 0

  const currentLlmKey = config?.llm
    ? `${config.llm.baseURL.trim()}|${config.llm.modelName.trim()}`
    : ''
  const visionKnown = Boolean(
    config?.llm.multimodalSource === 'manual' ||
      (config?.llm.visionCheckedFor && config.llm.visionCheckedFor === currentLlmKey),
  )
  const visionUnsupported = visionKnown && config?.llm.multimodal === false
  const visionStatusText = probingVision
    ? '检测中...'
    : visionKnown
      ? config?.llm.multimodal
        ? '支持识图'
        : '不支持识图'
      : '待自动检测'
  const canProbeVision = Boolean(
    config?.llm.apiKey?.trim() && config?.llm.baseURL?.trim() && config?.llm.modelName?.trim(),
  )

  async function applyPatch(patch: Partial<AppConfig>): Promise<void> {
    setErrorText(null)
    try {
      await onSave(patch)
    } catch (err) {
      setErrorText(`设置未生效：${getErrorMessage(err)}`)
    }
  }

  async function handleGlobalToggle(key: RolePermissionKey, nextVal: boolean): Promise<void> {
    const nextPermissions: PermissionsConfig = {
      defaults: { ...permissions.defaults, [key]: nextVal },
      byRole: permissions.byRole,
    }
    await applyPatch({ permissions: nextPermissions })
  }

  async function handleRoleOverride(
    roleId: string,
    key: RolePermissionKey,
    nextVal: boolean | 'inherit',
  ): Promise<void> {
    const nextPermissions = patchRolePermissionOverride(permissions, roleId, key, nextVal)
    await applyPatch({ permissions: nextPermissions })
  }

  async function handleResetRoleOverrides(roleId: string): Promise<void> {
    const nextPermissions = clearRolePermissionOverrides(permissions, roleId)
    await applyPatch({ permissions: nextPermissions })
  }

  async function handleResumeWitness(): Promise<void> {
    const base = config?.witness ?? DEFAULT_WITNESS_CONFIG
    await applyPatch({ witness: { ...base, paused: false } })
  }

  async function handleProbeVision(): Promise<void> {
    if (!canProbeVision || probingVision || typeof window === 'undefined') return
    setProbingVision(true)
    setNotice(null)
    setErrorText(null)
    try {
      const res = await window.opengal.llm.probeVision()
      if (!res.success) {
        setErrorText(res.error || '识图能力检测未完成')
      } else if (res.data === 'unknown') {
        setNotice('暂时未能确认主模型识图能力，可稍后重试')
      }
    } catch (err) {
      setErrorText(getErrorMessage(err))
    } finally {
      setProbingVision(false)
    }
  }

  async function persistTools(overrides: {
    provider?: 'local' | 'bing' | 'tavily'
    tavilyKey?: string
    fileDirs?: string[]
  }): Promise<void> {
    const nextProvider = overrides.provider ?? provider
    const nextTavilyKey = overrides.tavilyKey ?? tavilyKey
    const nextDirs = (overrides.fileDirs ?? fileDirs).map((d) => d.trim()).filter(Boolean)
    await applyPatch({
      tools: {
        webSearch: { provider: nextProvider, tavilyKey: nextTavilyKey.trim() },
        fileSearchDirs: nextDirs,
      },
    })
  }

  async function persistExcludeKeywords(nextList: string[]): Promise<void> {
    const base = config?.witness ?? DEFAULT_WITNESS_CONFIG
    await applyPatch({
      witness: { ...base, excludeKeywords: nextList },
    })
  }

  function addKeyword(): void {
    const kw = newKeyword.trim()
    if (!kw) return
    const next = [...new Set([...excludeKeywords, kw])]
    setExcludeKeywords(next)
    setNewKeyword('')
    void persistExcludeKeywords(next)
  }

  function addFileDir(): void {
    const dir = newDir.trim()
    if (!dir) return
    const next = [...new Set([...fileDirs, dir])]
    setFileDirs(next)
    setNewDir('')
    void persistTools({ fileDirs: next })
  }

  const effectiveForSelected = resolveRolePermissions(permissions, selectedRoleId)
  const witnessPaused = Boolean(config?.witness.paused)

  return (
    <div className="space-y-6">
      {errorText ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {errorText}
        </div>
      ) : null}

      <div className="geist-surface space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Shield className="size-4 text-muted-foreground" />
            <span>作用范围</span>
          </div>
          {selectedRoleId && selectedRoleOverrideCount > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void handleResetRoleOverrides(selectedRoleId)}
            >
              <RotateCcw className="size-3.5" />
              恢复跟随全局（<span className="font-mono tabular-nums">{selectedRoleOverrideCount}</span>）
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={targetScope === 'global' ? 'default' : 'outline'}
            onClick={() => setTargetScope('global')}
          >
            全局默认
          </Button>

          {roles.length > 0 ? (
            <div className="min-w-[220px] flex-1 sm:max-w-[300px]">
              <Select
                value={selectedRoleId ?? ''}
                onValueChange={(val) => {
                  if (val) setTargetScope(val)
                }}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="按单个角色覆盖权限..." />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((role) => {
                    const count = countRolePermissionOverrides(permissions, role.id)
                    const name = role.displayName ?? role.name
                    return (
                      <SelectItem key={role.id} value={role.id} className="text-xs">
                        {count > 0 ? `${name}（${count} 项独立设置）` : name}
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </div>
          ) : selectedRoleId ? (
            <span className="rounded-md border border-border bg-secondary px-2.5 py-1 font-mono text-xs text-foreground">
              {selectedRoleId}
            </span>
          ) : null}
        </div>

        <p className="text-xs text-muted-foreground">
          {selectedRoleId
            ? `正在单独设置「${selectedRole?.displayName ?? selectedRole?.name ?? selectedRoleId}」的权限；未单独指定的项自动跟随全局默认。权限仅保存在本机，不会随导出角色卡外流。`
            : '全局默认适用于所有未单独指定权限的角色，新导入或新建的角色也会自动沿用这里的基线。'}
        </p>
      </div>

      <div className="geist-surface flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-muted-foreground">主模型画面理解：</span>
          <span className="truncate font-mono text-foreground">
            {config?.llm.modelName?.trim() || '未配置模型'}
          </span>
          <span className="rounded-full border border-border bg-secondary px-2 py-0.5 text-xs text-foreground">
            {visionStatusText}
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canProbeVision || probingVision}
          onClick={() => void handleProbeVision()}
        >
          重新检测
        </Button>
      </div>
      {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}

      {witnessPaused ? (
        <div className="geist-surface flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
          <span className="text-foreground">
            陪伴见证已在桌宠上暂停，各角色的独立见证权限均已保留。
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => void handleResumeWitness()}>
            <Play className="size-3.5" />
            继续见证
          </Button>
        </div>
      ) : null}

      {PERMISSION_GROUPS.map((group) => {
        const GroupIcon = group.icon
        return (
          <section key={group.id} className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <GroupIcon className="size-4 text-muted-foreground" />
                <span>{group.title}</span>
              </div>
              {group.id === 'screen' && visionUnsupported ? (
                <span className="text-xs text-muted-foreground">
                  当前主模型不支持识图，看屏幕类工具暂不生效
                </span>
              ) : null}
            </div>

            <div className="geist-surface divide-y divide-border">
              {group.items.map((item) => {
                const defaultVal = permissions.defaults[item.key]
                const roleOverride = selectedRoleId
                  ? permissions.byRole[selectedRoleId]?.[item.key]
                  : undefined
                const effectiveVal = effectiveForSelected[item.key]

                return (
                  <div
                    key={item.key}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                  >
                    <div className="min-w-[220px] flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{item.title}</span>
                        {selectedRoleId && roleOverride !== undefined ? (
                          <span className="rounded-full border border-border bg-secondary px-2 py-0.5 text-xs text-muted-foreground">
                            独立设置
                          </span>
                        ) : null}
                        {item.requiresVision && visionUnsupported && effectiveVal ? (
                          <span className="text-xs text-muted-foreground">需切换支持识图的主模型</span>
                        ) : null}
                        {item.isPluginsGate && onOpenPluginsTab ? (
                          <button
                            type="button"
                            onClick={onOpenPluginsTab}
                            className="text-xs text-primary underline-offset-4 hover:underline"
                          >
                            管理插件
                          </button>
                        ) : null}
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {item.description}
                      </p>
                    </div>

                    {selectedRoleId ? (
                      <RoleOverrideSegmented
                        overrideValue={roleOverride}
                        defaultValue={defaultVal}
                        onChange={(next) => void handleRoleOverride(selectedRoleId, item.key, next)}
                      />
                    ) : (
                      <GlobalSwitch
                        on={defaultVal}
                        label={item.title}
                        onToggle={(next) => void handleGlobalToggle(item.key, next)}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}

      <div className="space-y-6 border-t border-border/60 pt-6">
        <div>
          <h3 className="text-sm font-semibold">全局共用参数</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            以下范围与连接参数对所有已开启对应权限的角色生效。
          </p>
        </div>

        <section className="space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <EyeOff className="size-4 text-muted-foreground" />
            <span>隐私保护窗口</span>
          </div>
          <p className="text-xs text-muted-foreground">
            前台程序名或窗口标题包含以下任意关键词时，按需查看屏幕、后台屏幕观察与陪伴见证都会跳过截图。
          </p>
          <div className="flex gap-2">
            <Input
              value={newKeyword}
              onChange={(e) => setNewKeyword(e.target.value)}
              placeholder="输入窗口或软件关键词，例如：密码、网银、微信"
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter') addKeyword()
              }}
            />
            <Button type="button" size="sm" variant="outline" onClick={addKeyword}>
              <Plus className="size-3.5" />
            </Button>
          </div>
          {excludeKeywords.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {excludeKeywords.map((kw) => (
                <span
                  key={kw}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary px-2 py-0.5 text-xs"
                >
                  <span>{kw}</span>
                  <button
                    type="button"
                    title="移除"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => {
                      const next = excludeKeywords.filter((item) => item !== kw)
                      setExcludeKeywords(next)
                      void persistExcludeKeywords(next)
                    }}
                  >
                    <Trash2 className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </section>

        <WitnessSettings config={config} onSave={onSave} embeddedInPermissions />

        <section className="space-y-2.5 border-t border-border/50 pt-5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Globe className="size-4 text-muted-foreground" />
            <span>联网搜索源</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">搜索引擎</label>
              <Select
                value={provider}
                onValueChange={(v) => {
                  const next = v as 'local' | 'bing' | 'tavily'
                  setProvider(next)
                  void persistTools({ provider: next })
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="local">本机直连多引擎（免密钥）</SelectItem>
                  <SelectItem value="tavily">Tavily 搜索（精准摘要）</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Tavily 密钥</label>
              <Input
                type="password"
                value={tavilyKey}
                onChange={(e) => setTavilyKey(e.target.value)}
                onBlur={() => void persistTools({ tavilyKey })}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') void persistTools({ tavilyKey })
                }}
                placeholder={provider === 'tavily' ? '填入 Tavily Key 后移开焦点自动生效' : '切换到 Tavily 后填写'}
                disabled={provider !== 'tavily'}
              />
            </div>
          </div>
        </section>

        <section className="space-y-2.5 border-t border-border/50 pt-5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FolderOpen className="size-4 text-muted-foreground" />
            <span>附加文件检索目录</span>
          </div>
          <p className="text-xs text-muted-foreground">
            默认允许在桌面、文档、下载目录检索文件名，可在此追加其他常用目录。
          </p>
          <div className="flex gap-2">
            <Input
              value={newDir}
              onChange={(e) => setNewDir(e.target.value)}
              placeholder="输入目录绝对路径，例如 D:\MyProjects"
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter') addFileDir()
              }}
            />
            <Button type="button" size="sm" variant="outline" onClick={addFileDir}>
              <Plus className="size-3.5" />
            </Button>
          </div>
          {fileDirs.length > 0 ? (
            <div className="geist-surface divide-y divide-border">
              {fileDirs.map((dir) => (
                <div key={dir} className="flex items-center gap-2 px-3.5 py-2.5 text-sm">
                  <span className="flex-1 truncate font-mono text-xs">{dir}</span>
                  <button
                    type="button"
                    title="移除目录"
                    className="shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={() => {
                      const next = fileDirs.filter((item) => item !== dir)
                      setFileDirs(next)
                      void persistTools({ fileDirs: next })
                    }}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  )
}
