import * as React from 'react'
import type { RoleMode } from '@shared/types'
import { cn } from '@/lib/utils'

interface Props {
  value: RoleMode
  onChange: (mode: RoleMode) => void
  fullWidth?: boolean
  className?: string
}

export function RoleModeSwitch({ value, onChange, fullWidth = false, className }: Props): React.JSX.Element {
  return (
    <div
      className={cn(
        'inline-flex rounded-md border border-border bg-secondary p-0.5',
        fullWidth && 'flex w-full',
        className,
      )}
    >
      {(['agent', 'life'] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          onClick={() => onChange(mode)}
          aria-pressed={value === mode}
          className={cn(
            'rounded-[5px] px-2.5 py-1 font-mono text-[11px] font-medium tracking-tight transition-[color,background-color,box-shadow]',
            fullWidth && 'flex-1 py-1',
            value === mode
              ? 'bg-background text-foreground ring-1 ring-border'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {mode === 'agent' ? 'Agent' : 'Life'}
        </button>
      ))}
    </div>
  )
}
