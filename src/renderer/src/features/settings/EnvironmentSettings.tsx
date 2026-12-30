import * as React from 'react'
import { FolderOpen, Gamepad2, HardDrive, Monitor, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox, CheckboxIndicator } from '@/components/ui/checkbox'
import type { AppConfig } from '@shared/types'
import type { StorageUsage } from '@shared/app/storage'
import { getErrorMessage } from '@shared/app/errors'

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

export function EnvironmentSettings({ config, onSave }: EnvironmentSettingsProps): React.JSX.Element {
  const [gameEnabled, setGameEnabled] = React.useState(config?.gameMode.enabled ?? true)
  const [games, setGames] = React.useState<string[]>(config?.gameMode.games ?? [])
  const [newGame, setNewGame] = React.useState('')
  const [excludeSelf, setExcludeSelf] = React.useState(config?.screen?.excludeSelf ?? true)
  const [errorText, setErrorText] = React.useState<string | null>(null)
  const [usage, setUsage] = React.useState<StorageUsage | null>(null)

  React.useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      void window.opengal.storage.usage().then((res) => {
        if (res.success && res.data) setUsage(res.data)
      }).catch(() => {})
    } catch {
      // 旧版环境无存储统计时静默跳过
    }
  }, [])

  React.useEffect(() => {
    if (!config) return
    setGameEnabled(config.gameMode.enabled)
    setGames(config.gameMode.games)
    setExcludeSelf(config.screen?.excludeSelf ?? true)
  }, [config])

  async function persistEnv(overrides: {
    gameEnabled?: boolean
    games?: string[]
    excludeSelf?: boolean
  } = {}): Promise<void> {
    const nextGameEnabled = overrides.gameEnabled ?? gameEnabled
    const nextGames = overrides.games ?? games
    const nextExcludeSelf = overrides.excludeSelf ?? excludeSelf
    setErrorText(null)
    try {
      await onSave({
        gameMode: {
          enabled: nextGameEnabled,
          games: nextGames.map((g) => g.trim()).filter(Boolean),
        },
        screen: {
          watch: config?.screen?.watch ?? false,
          excludeSelf: nextExcludeSelf,
        },
      })
    } catch (err) {
      setErrorText(`设置未生效：${getErrorMessage(err)}`)
    }
  }

  function addGame(): void {
    const trimmed = newGame.trim()
    if (!trimmed) return
    const next = [...new Set([...games, trimmed])]
    setGames(next)
    setNewGame('')
    void persistEnv({ games: next })
  }

  return (
    <div className="space-y-5">
      {errorText ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {errorText}
        </div>
      ) : null}

      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Gamepad2 className="size-4 text-muted-foreground" />
          <span>游戏模式</span>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-muted-foreground">启用游戏免打扰</label>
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
          前台进程名或窗口标题匹配以下关键词时判定为正在游戏，已开启前台应用感知的角色会缩短回复并放慢主动搭话频率。
        </p>
        <div className="flex gap-2">
          <Input
            value={newGame}
            onChange={(e) => setNewGame(e.target.value)}
            placeholder="游戏关键词，例如 endfield、原神、明日方舟"
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') addGame()
            }}
          />
          <Button type="button" size="sm" variant="outline" onClick={addGame}>
            <Plus className="size-3.5" />
          </Button>
        </div>
        <div className="geist-surface divide-y divide-border">
          {games.length === 0 ? (
            <div className="p-5 text-center text-xs text-muted-foreground">
              暂无游戏关键词，添加后即时生效
            </div>
          ) : (
            games.map((g) => (
              <div key={g} className="flex items-center gap-2 px-3.5 py-2.5 text-sm">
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
          <Monitor className="size-4 text-muted-foreground" />
          <span>录屏与桌面画面</span>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-muted-foreground">系统截图时隐藏桌宠窗口</label>
          <span className="relative inline-flex">
            <Checkbox
              checked={excludeSelf}
              onChange={(e) => {
                const next = e.target.checked
                setExcludeSelf(next)
                void persistEnv({ excludeSelf: next })
              }}
            />
            <CheckboxIndicator />
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          开启后角色查看屏幕时不会拍到桌宠自己；需要用 OBS 等录屏软件录制桌宠窗口时可暂时关闭。
        </p>
      </div>

      <div className="space-y-3 border-t border-border/50 pt-5">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <HardDrive className="size-4 text-muted-foreground" />
          <span>存储</span>
        </div>
        {usage ? (
          <div className="geist-surface divide-y divide-border text-xs">
            {(
              [
                ['记忆', usage.memory],
                ['角色素材', usage.roles],
                ['运行记录', usage.logs],
                ['临时文件', usage.cache],
                ['设置与偏好', usage.preferences],
                ['备份', usage.backups],
              ] as const
            ).map(([label, bytes]) => (
              <div key={label} className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-muted-foreground">{label}</span>
                <span className="font-mono tabular-nums">{formatBytes(bytes)}</span>
              </div>
            ))}
            <div className="flex items-center justify-between px-3.5 py-2.5 font-medium">
              <span>合计</span>
              <span className="font-mono tabular-nums">{formatBytes(usage.total)}</span>
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">统计中...</p>
        )}
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              if (typeof window === 'undefined') return
              try {
                void window.opengal.storage.reveal()
              } catch {
                // 旧版环境无存储打开能力时静默跳过
              }
            }}
          >
            <FolderOpen className="size-3.5" /> 打开数据目录
          </Button>
          {usage && (
            <span
              className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
              title={usage.dataRoot}
            >
              {usage.dataRoot}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
