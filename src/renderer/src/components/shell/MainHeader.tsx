import * as React from 'react'
import { cn } from '@/lib/utils'
import { DRAG, NO_DRAG } from './drag'

interface MainHeaderProps {
  children?: React.ReactNode
  actions?: React.ReactNode
  reserveWindowControls?: boolean
  className?: string
}

export function MainHeader({
  children,
  actions,
  reserveWindowControls = false,
  className,
}: MainHeaderProps): React.JSX.Element {
  return (
    <header
      style={DRAG}
      className={cn(
        'flex h-12 shrink-0 select-none items-center justify-between gap-3 border-b bg-card/40 pl-4',
        reserveWindowControls ? 'pr-36' : 'pr-4',
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2" style={NO_DRAG}>
        {children}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-1.5" style={NO_DRAG}>
          {actions}
        </div>
      ) : null}
    </header>
  )
}
