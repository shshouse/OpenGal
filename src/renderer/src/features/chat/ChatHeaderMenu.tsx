import * as React from 'react'
import { Moon, MoreHorizontal, Pause, Play, Trash2 } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { ContextUsagePanel } from './ContextUsagePanel'

interface Props {
  running: boolean
  lifeMode: boolean
  lifePaused: boolean
  onToggleRunning: () => void
  onToggleLifePaused: () => void
  onClear: () => void
}

const ITEM =
  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-accent [&_svg]:size-3.5 [&_svg]:shrink-0'

export function ChatHeaderMenu({
  running,
  lifeMode,
  lifePaused,
  onToggleRunning,
  onToggleLifePaused,
  onClear,
}: Props): React.JSX.Element {
  const [open, setOpen] = React.useState(false)
  const [confirmClear, setConfirmClear] = React.useState(false)

  function handleOpenChange(next: boolean): void {
    setOpen(next)
    if (!next) setConfirmClear(false)
  }

  function act(action: () => void): void {
    action()
    handleOpenChange(false)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="更多"
          aria-label="更多"
          className={cn(
            'flex size-8 items-center justify-center rounded-md border transition-colors',
            open
              ? 'border-border bg-accent text-foreground'
              : 'border-transparent text-muted-foreground hover:border-border hover:bg-secondary hover:text-foreground',
          )}
        >
          <MoreHorizontal className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-60 p-1.5">
        {running ? (
          <button type="button" className={ITEM} onClick={() => act(onToggleRunning)}>
            <Moon />
            休息
          </button>
        ) : null}
        {running && lifeMode ? (
          <button type="button" className={ITEM} onClick={() => act(onToggleLifePaused)}>
            {lifePaused ? <Play /> : <Pause />}
            {lifePaused ? '继续自主生活' : '暂停自主生活'}
          </button>
        ) : null}
        {running ? <div className="my-1 h-px bg-border" /> : null}
        <ContextUsagePanel />
        <div className="my-1 h-px bg-border" />
        <button
          type="button"
          className={cn(
            ITEM,
            confirmClear
              ? 'bg-destructive/15 text-destructive hover:bg-destructive/20'
              : 'text-destructive hover:bg-destructive/10',
          )}
          onClick={() => (confirmClear ? act(onClear) : setConfirmClear(true))}
        >
          <Trash2 />
          {confirmClear ? '确认清空？再点一次' : '清空聊天记录'}
        </button>
      </PopoverContent>
    </Popover>
  )
}
