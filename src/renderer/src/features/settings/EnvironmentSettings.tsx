import * as React from 'react'
import { Gamepad2, Plus, Trash2, Globe, FolderOpen, Monitor, HardDrive } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox, CheckboxIndicator } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { AppConfig } from '@shared/types'
import type { StorageUsage } from '@shared/app/storage'
import { getErrorMessage } from '@shared/app/errors'
import { WitnessSettings } from './WitnessSettings'

interface EnvironmentSettingsProps {
  config: AppConfig | null
  onSave: (next: Partial<AppConfig>) => Promise<void>
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function EnvironmentSettings({ config, onSave }: EnvironmentSettingsProps) {
  const [gameEnabled, setGameEnabled] = React.useState(true)
  const [screenWatch, setScreenWatch] = React.useState(false)
  const [games, setGames] = React.useState<string[]>([])
  const [newGame, setNewGame] = React.useState('')
  const [provider, setProvider] = React.useState<'local' | 'bing' | 'tavily'>('local')
  const [tavilyKey, setTavilyKey] = React.useState('')
  const [fileDirs, setFileDirs] = React.useState<string[]>([])
  const [newDir, setNewDir] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [status, setStatus] = React.useState<string | null>(null)
  const [usage, setUsage] = React.useState<StorageUsage | null>(null)

  React.useEffect(() => {
    try {
      void window.opengal.storage.usage().then((res) => {
        if (res.success && res.data) setUsage(res.data)
      }).catch(() => {})
    } catch {
      // 旧版 preload 没有存储接口
    }
  }, [])

  React.useEffect(() => {
    if (!config) return
    setGameEnabled(config.gameMode.enabled)
    setScreenWatch(config.screen?.watch ?? false)
    setGames(config.gameMode.games)
    setProvider(config.tools.webSearch.provider === 'bing' ? 'local' : config.tools.webSearch.provider)
    setTavilyKey(config.tools.webSearch.tavilyKey)
    setFileDirs(config.tools.fileSearchDirs)
  }, [config])

  async function persistEnv(overrides: {
    gameEnabled?: boolean
    screenWatch?: boolean
    games?: string[]
    provider?: 'local' | 'bing' | 'tavily'
    tavilyKey?: string
    fileDirs?: string[]
  } = {}): Promise<void> {
    const nextGameEnabled = overrides.gameEnabled ?? gameEnabled
    const nextScreenWatch = overrides.screenWatch ?? screenWatch
    const nextGames = overrides.games ?? games
    const nextProvider = overrides.provider ?? provider
    const nextTavilyKey = overrides.tavilyKey ?? tavilyKey
    const nextFileDirs = overrides.fileDirs ?? fileDirs
    setSaving(true)
    setStatus(null)
    try {
      await onSave({
        gameMode: { enabled: nextGameEnabled, games: nextGames.map((g) => g.trim()).filter(Boolean) },
        screen: { watch: nextScreenWatch, excludeSelf: config?.screen?.excludeSelf ?? true },
        tools: {
          webSearch: { provider: nextProvider, tavilyKey: nextTavilyKey.trim() },
          fileSearchDirs: nextFileDirs.map((d) => d.trim()).filter(Boolean),
        },
      })
      setStatus('已保存')
    } catch (err) {
      setStatus(`保存失败: ${getErrorMessage(err)}`)
    } finally {
      setSaving(false)
    }
  }

  async function handleSave(): Promise<void> {
    await persistEnv()
  }

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Monitor className="size-4" /> 屏幕
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-muted-foreground">让角色能看到屏幕</label>
          <span className="relative inline-flex">
            <Checkbox
              checked={screenWatch}
              onChange={(e) => {
                const next = e.target.checked
                setScreenWatch(next)
                void persistEnv({ screenWatch: next })
              }}
            />
            <CheckboxIndicator />
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          打开后角色能察觉屏幕的变化，并自己决定要不要细看。画面留在本机，只有角色真的要看的时候才发给模型。关闭时完全不采集。
        </p>
      </div>

      <WitnessSettings config={config} onSave={onSave} />

      <div className="space-y-3 border-t border-border/50 pt-5">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Gamepad2 className="size-4" /> 游戏模式
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-muted-foreground">启用</label>
          <span className="relative inline-flex">
            <Checkbox
              checked={gameEnabled}
              onChange={(e) => {
                const next = e.target.checked
                setGameEnabled(next)
                void persistEnv({ gameEnabled: next })
              }}
            />
            <CheckboxIndicator />
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          匹配规则：进程名或窗口标题包含关键词即判定为游戏。游戏运行时角色知道你在玩什么、回复更简短、语音响应冷却加倍。
        </p>
        <div className="flex gap-2">
          <Input
            value={newGame}
            onChange={(e) => setNewGame(e.target.value)}
            placeholder="游戏关键词，如 endfield、原神（进程名或窗口标题包含即可）"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newGame.trim()) {
                const next = [...new Set([...games, newGame.trim()])]
                setGames(next)
                setNewGame('')
                void persistEnv({ games: next })
              }
            }}
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (!newGame.trim()) return
              const next = [...new Set([...games, newGame.trim()])]
              setGames(next)
              setNewGame('')
              void persistEnv({ games: next })
            }}
          >
            <Plus className="size-3.5" />
          </Button>
        </div>
        <div className="geist-surface divide-y divide-border">
          {games.length === 0 ? (
            <div className="p-5 text-center text-xs text-muted-foreground">
              暂无游戏，添加关键词后生效
            </div>
          ) : (
            games.map((g) => (
              <div
                key={g}
                className="flex items-center gap-2 px-3.5 py-2.5 text-sm"
              >
                <span className="flex-1 truncate">{g}</span>
                <button
                  type="button"
                  title="删除"
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() => {
                    const next = games.filter((x) => x !== g)
                    setGames(next)
                    void persistEnv({ games: next })
                  }}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="space-y-3 border-t border-border/50 pt-5">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Globe className="size-4" /> 联网搜索
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs font-medium text-muted-foreground">搜索源</label>
            <Select
              value={provider}
              onValueChange={(v) => {
                const next = v as 'local' | 'bing' | 'tavily'
                setProvider(next)
                void persistEnv({ provider: next })
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="local">本地多引擎（免配置）</SelectItem>
                <SelectItem value="tavily">Tavily API（质量更高）</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Tavily API Key</label>
            <Input
              value={tavilyKey}
              onChange={(e) => setTavilyKey(e.target.value)}
              placeholder={provider === 'tavily' ? '必填，tavily.com 免费注册' : '切到 Tavily 后填写'}
              disabled={provider !== 'tavily'}
            />
          </div>
        </div>
      </div>

      <div className="space-y-3 border-t border-border/50 pt-5">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <FolderOpen className="size-4" /> 文件搜索目录
        </div>
        <p className="text-xs text-muted-foreground">
          角色的 local_file_search 工具默认搜索文档/下载/桌面，这里可追加其他目录（只搜文件名，不读内容）。
        </p>
        <div className="flex gap-2">
          <Input
            value={newDir}
            onChange={(e) => setNewDir(e.target.value)}
            placeholder="绝对路径，如 D:\MyProjects"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newDir.trim()) {
                const next = [...new Set([...fileDirs, newDir.trim()])]
                setFileDirs(next)
                setNewDir('')
                void persistEnv({ fileDirs: next })
              }
            }}
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (!newDir.trim()) return
              const next = [...new Set([...fileDirs, newDir.trim()])]
              setFileDirs(next)
              setNewDir('')
              void persistEnv({ fileDirs: next })
            }}
          >
            <Plus className="size-3.5" />
          </Button>
        </div>
        {fileDirs.length > 0 && (
          <div className="geist-surface divide-y divide-border">
            {fileDirs.map((d) => (
              <div
                key={d}
                className="flex items-center gap-2 px-3.5 py-2.5 text-sm"
              >
                <span className="flex-1 truncate">{d}</span>
                <button
                  type="button"
                  title="删除"
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() => {
                    const next = fileDirs.filter((x) => x !== d)
                    setFileDirs(next)
                    void persistEnv({ fileDirs: next })
                  }}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3 border-t border-border/50 pt-5">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <HardDrive className="size-4" /> 存储
        </div>
        {usage ? (
          <div className="geist-surface divide-y divide-border text-xs">
            {([
              ['记忆', usage.memory],
              ['角色素材', usage.roles],
              ['运行记录', usage.logs],
              ['临时文件', usage.cache],
              ['设置与偏好', usage.preferences],
              ['备份', usage.backups],
            ] as const).map(([label, bytes]) => (
              <div key={label} className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-muted-foreground">{label}</span>
                <span className="tabular-nums">{formatBytes(bytes)}</span>
              </div>
            ))}
            <div className="flex items-center justify-between px-3.5 py-2.5 font-medium">
              <span>合计</span>
              <span className="tabular-nums">{formatBytes(usage.total)}</span>
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">读取中...</p>
        )}
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => {
            try {
              void window.opengal.storage.reveal()
            } catch {
              // 旧版 preload 没有存储接口
            }
          }}>
            <FolderOpen className="size-3.5" /> 打开数据目录
          </Button>
          {usage && (
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={usage.dataRoot}>
              {usage.dataRoot}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-border/50 pt-5">
        <Button onClick={handleSave} disabled={saving} size="sm">
          {saving ? '保存中...' : '保存'}
        </Button>
        {status && <span className="text-xs text-muted-foreground">{status}</span>}
      </div>
    </div>
  )
}
