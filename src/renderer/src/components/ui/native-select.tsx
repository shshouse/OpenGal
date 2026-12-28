import * as React from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

export type NativeSelectProps = React.SelectHTMLAttributes<HTMLSelectElement>

/** 允许空值选项的原生下拉框，视觉与 Radix SelectTrigger 保持一致 */
export const NativeSelect = React.forwardRef<HTMLSelectElement, NativeSelectProps>(
  ({ className, children, ...props }, ref) => (
    <div className="relative flex min-w-0 flex-1 items-center">
      <select
        ref={ref}
        className={cn(
          'h-8 w-full appearance-none rounded-md border border-input bg-background pl-3 pr-8 text-[13px] text-foreground transition-[color,background-color,border-color,box-shadow] [color-scheme:dark] hover:border-foreground/25 focus-visible:border-foreground/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/10 disabled:cursor-not-allowed disabled:opacity-45',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute right-2.5 size-3.5 text-muted-foreground"
      />
    </div>
  ),
)
NativeSelect.displayName = 'NativeSelect'
