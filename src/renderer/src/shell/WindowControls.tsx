import * as React from 'react'
import { Copy, Minus, Square, X } from 'lucide-react'
import { NO_DRAG } from './drag'

export function WindowControls(): React.JSX.Element {
  const [maximized, setMaximized] = React.useState(false)

  React.useEffect(() => {
    const sync = (): void => {
      void window.opengal?.window?.isMaximized?.().then(setMaximized).catch(() => {
        // 测试或预览环境无 window IPC 时忽略
      })
    }
    sync()
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [])

  function handleMaximize(): void {
    void window.opengal?.window?.maximize?.()
    setMaximized((value) => !value)
  }

  return (
    <div
      className="pointer-events-auto fixed right-0 top-0 z-50 flex h-12 select-none items-start"
      style={NO_DRAG}
    >
      <button
        type="button"
        style={NO_DRAG}
        onClick={() => void window.opengal?.window?.minimize?.()}
        className="flex h-12 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        aria-label="最小化"
        title="最小化"
      >
        <Minus className="size-3.5" />
      </button>
      <button
        type="button"
        style={NO_DRAG}
        onClick={handleMaximize}
        className="flex h-12 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        aria-label={maximized ? '还原' : '最大化'}
        title={maximized ? '还原' : '最大化'}
      >
        {maximized ? <Copy className="size-3.5" /> : <Square className="size-3.5" />}
      </button>
      <button
        type="button"
        style={NO_DRAG}
        onClick={() => void window.opengal?.window?.close?.()}
        className="flex h-12 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground"
        aria-label="关闭"
        title="关闭"
      >
        <X className="size-3.5" />
      </button>
    </div>
  )
}
