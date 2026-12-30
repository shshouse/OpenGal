import * as React from 'react'
import { Eye, Play, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox, CheckboxIndicator } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { DEFAULT_WITNESS_CONFIG, type WitnessConfig } from '@shared/app/config'
import type { AppConfig } from '@shared/types'
import type {
  WitnessDisplayInfo,
  WitnessRoleFramesUsage,
  WitnessStatus,
} from '@shared/witness/types'
import { getErrorMessage } from '@shared/app/errors'

interface WitnessSettingsProps {
  config: AppConfig | null
  onSave: (next: Partial<AppConfig>) => Promise<void>
  embeddedInPermissions?: boolean
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function WitnessSettings({
  config,
  onSave,
  embeddedInPermissions = false,
}: WitnessSettingsProps): React.JSX.Element {
  const initial = config?.witness ?? DEFAULT_WITNESS_CONFIG
  const [enabled, setEnabled] = React.useState(initial.enabled)
  const [captureIntervalSec, setCaptureIntervalSec] = React.useState(String(initial.captureIntervalSec))
  const [judgeIntervalSec, setJudgeIntervalSec] = React.useState(String(initial.judgeIntervalSec))
  const [displayIds, setDisplayIds] = React.useState<string[]>(initial.displayIds)
  const [excludeKeywords, setExcludeKeywords] = React.useState<string[]>(initial.excludeKeywords)
  const [newKeyword, setNewKeyword] = React.useState('')
  const [displays, setDisplays] = React.useState<WitnessDisplayInfo[]>([])
  const [usageList, setUsageList] = React.useState<WitnessRoleFramesUsage[]>([])
  const [liveStatus, setLiveStatus] = React.useState<WitnessStatus | null>(null)
  const [confirmRoleId, setConfirmRoleId] = React.useState<string | null>(null)
  const [clearingRoleId, setClearingRoleId] = React.useState<string | null>(null)
  const [hint, setHint] = React.useState<string | null>(null)

  const refreshDisplays = React.useCallback(async () => {
    if (typeof window === 'undefined') return
    try {
      const res = await window.opengal.witness?.listDisplays?.()
      if (res?.success && Array.isArray(res.data)) setDisplays(res.data)
    } catch {
      // 忽略旧环境缺失
    }
  }, [])

  const refreshUsage = React.useCallback(async () => {
    if (typeof window === 'undefined') return
    try {
      const res = await window.opengal.witness?.framesUsage?.()
      if (res?.success && Array.isArray(res.data)) setUsageList(res.data)
    } catch {
      // 忽略旧环境缺失
    }
  }, [])

  React.useEffect(() => {
    if (typeof window === 'undefined') return
    void refreshDisplays()
    void refreshUsage()
    void window.opengal.witness?.status?.().then((res) => {
      if (res?.success && res.data) setLiveStatus(res.data)
    }).catch(() => {})
    const off = window.opengal.witness?.onChanged?.((st) => setLiveStatus(st))
    return () => {
      off?.()
    }
  }, [refreshDisplays, refreshUsage])

  React.useEffect(() => {
    if (!config?.witness) return
    setEnabled(config.witness.enabled)
    setCaptureIntervalSec(String(config.witness.captureIntervalSec))
    setJudgeIntervalSec(String(config.witness.judgeIntervalSec))
    setDisplayIds(config.witness.displayIds)
    setExcludeKeywords(config.witness.excludeKeywords)
  }, [config?.witness])

  async function saveWitness(overrides: Partial<WitnessConfig> = {}): Promise<void> {
    const next: WitnessConfig = {
      enabled: overrides.enabled ?? enabled,
      paused: overrides.paused ?? config?.witness.paused ?? false,
      captureIntervalSec:
        overrides.captureIntervalSec ?? (Number(captureIntervalSec) || DEFAULT_WITNESS_CONFIG.captureIntervalSec),
      judgeIntervalSec:
        overrides.judgeIntervalSec ?? (Number(judgeIntervalSec) || DEFAULT_WITNESS_CONFIG.judgeIntervalSec),
      displayIds: overrides.displayIds ?? displayIds,
      excludeKeywords: overrides.excludeKeywords ?? (config?.witness.excludeKeywords ?? excludeKeywords),
      sessionGapMin: config?.witness?.sessionGapMin ?? DEFAULT_WITNESS_CONFIG.sessionGapMin,
    }
    setHint(null)
    try {
      await onSave({ witness: next })
    } catch (err) {
      setHint(`未生效：${getErrorMessage(err)}`)
    }
  }

  function toggleDisplay(id: string, checked: boolean): void {
    const next = checked
      ? [...new Set([...displayIds, id])]
      : displayIds.filter((item) => item !== id)
    setDisplayIds(next)
    void saveWitness({ displayIds: next })
  }

  function addKeyword(): void {
    const kw = newKeyword.trim()
    if (!kw) return
    const next = [...new Set([...excludeKeywords, kw])]
    setExcludeKeywords(next)
    setNewKeyword('')
    void saveWitness({ excludeKeywords: next })
  }

  async function handleClearFrames(roleId: string): Promise<void> {
    if (typeof window === 'undefined') return
    setClearingRoleId(roleId)
    setHint(null)
    try {
      const res = await window.opengal.witness.clearFrames(roleId)
      if (!res.success || !res.data) {
        setHint(res.error || '清除未完成')
      } else {
        setHint(`已清除 ${res.data.deletedFiles} 张画面，释放 ${formatBytes(res.data.freedBytes)}`)
        await refreshUsage()
      }
    } catch (err) {
      setHint(`清除未完成：${getErrorMessage(err)}`)
    } finally {
      setClearingRoleId(null)
      setConfirmRoleId(null)
    }
  }

  const visionReady = config?.llm.multimodal !== false

  return (
    <div className="space-y-3 border-t border-border/50 pt-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Eye className="size-4 text-muted-foreground" />
          <span>{embeddedInPermissions ? '陪伴见证采样与画面' : '陪伴见证'}</span>
        </div>
        {liveStatus?.active ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary px-2 py-0.5 text-xs text-foreground">
            <span className="size-1.5 rounded-full bg-online" />
            {liveStatus.currentActivity ? `见证中：${liveStatus.currentActivity}` : '见证中'}
          </span>
        ) : liveStatus?.reason === 'paused-user' || config?.witness.paused ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void saveWitness({ paused: false })}
          >
            <Play className="size-3.5" />
            继续见证
          </Button>
        ) : null}
      </div>

      {!embeddedInPermissions ? (
        <>
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-muted-foreground">开启陪伴见证</label>
            <span className="relative inline-flex">
              <Checkbox
                checked={enabled}
                onChange={(e) => {
                  const next = e.target.checked
                  setEnabled(next)
                  void saveWitness({ enabled: next, ...(next ? { paused: false } : {}) })
                }}
              />
              <CheckboxIndicator />
            </span>
          </div>

          <p className="text-xs text-muted-foreground">
            角色醒着时定期观察所选屏幕，把重要瞬间、游戏选择与经历记入长期记忆，以后问起能回忆当时的内容和画面。
          </p>
        </>
      ) : null}

      {!visionReady && (
        <div className="rounded-md border border-border bg-secondary/70 px-3 py-2 text-xs text-foreground">
          当前主模型不能识图，陪伴见证不会启动。
        </div>
      )}

      {visionReady && liveStatus?.reason === 'paused-errors' && (
        <div className="rounded-md border border-border bg-secondary/70 px-3 py-2 text-xs text-foreground">
          连续多次画面分析未成功，陪伴见证已暂停，检查主模型后重新开启即可恢复。
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">截图间隔（秒，3-60）</label>
          <Input
            className="font-mono tabular-nums"
            value={captureIntervalSec}
            onChange={(e) => setCaptureIntervalSec(e.target.value.replace(/\D/g, ''))}
            onBlur={() => void saveWitness()}
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">整理间隔（秒，60-600）</label>
          <Input
            className="font-mono tabular-nums"
            value={judgeIntervalSec}
            onChange={(e) => setJudgeIntervalSec(e.target.value.replace(/\D/g, ''))}
            onBlur={() => void saveWitness()}
          />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium text-muted-foreground">观察哪些屏幕</label>
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => void refreshDisplays()}
          >
            <RefreshCw className="size-3" /> 刷新
          </button>
        </div>
        <p className="text-xs text-muted-foreground">未勾选时默认只观察主屏。</p>
        {displays.length > 0 && (
          <div className="geist-surface divide-y divide-border">
            {displays.map((d) => {
              const checked = displayIds.includes(d.id)
              return (
                <label
                  key={d.id}
                  className="flex cursor-pointer items-center justify-between px-3.5 py-2.5 text-sm"
                >
                  <span className="truncate">{d.label}</span>
                  <span className="relative inline-flex">
                    <Checkbox
                      checked={checked}
                      onChange={(e) => toggleDisplay(d.id, e.target.checked)}
                    />
                    <CheckboxIndicator />
                  </span>
                </label>
              )
            })}
          </div>
        )}
      </div>

      {!embeddedInPermissions ? (
        <div className="space-y-2">
          <label className="text-xs font-medium text-muted-foreground">不记录的窗口关键词</label>
          <p className="text-xs text-muted-foreground">
            前台程序名或窗口标题包含以下任意关键词时跳过截图。
          </p>
          <div className="flex gap-2">
            <Input
              value={newKeyword}
              onChange={(e) => setNewKeyword(e.target.value)}
              placeholder="例如：密码、网银、微信"
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter') addKeyword()
              }}
            />
            <Button type="button" size="sm" variant="outline" onClick={addKeyword}>
              <Plus className="size-3.5" />
            </Button>
          </div>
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
                    void saveWitness({ excludeKeywords: next })
                  }}
                >
                  <Trash2 className="size-3" />
                </button>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium text-muted-foreground">已保留的见证画面</label>
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => void refreshUsage()}
          >
            <RefreshCw className="size-3" /> 刷新
          </button>
        </div>
        {usageList.length === 0 ? (
          <p className="text-xs text-muted-foreground">暂无已保存的见证画面</p>
        ) : (
          <div className="geist-surface divide-y divide-border text-xs">
            {usageList.map((item) => (
              <div key={item.roleId} className="space-y-2 px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{item.roleName}</span>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {item.fileCount} 张 · {formatBytes(item.bytes)}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={item.fileCount === 0 || clearingRoleId === item.roleId}
                      onClick={() => setConfirmRoleId(item.roleId)}
                    >
                      清除见证画面
                    </Button>
                  </div>
                </div>
                {confirmRoleId === item.roleId && (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-secondary/70 px-2.5 py-2">
                    <span>确认清除「{item.roleName}」的见证画面？文字记忆会保留。</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmRoleId(null)}
                      >
                        取消
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={clearingRoleId === item.roleId}
                        onClick={() => void handleClearFrames(item.roleId)}
                      >
                        {clearingRoleId === item.roleId ? '清除中...' : '确认清除'}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </div>
  )
}
