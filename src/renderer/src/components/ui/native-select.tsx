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
          'h-9 w-full appearance-none rounded-lg border-0 bg-secondary/85 pl-3 pr-8 text-sm text-foreground ring-1 ring-inset ring-white/[0.06] transition-[color,background-color,box-shadow] [color-scheme:dark] focus-visible:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/25 disabled:cursor-not-allowed disabled:opacity-45',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute right-2.5 size-4 text-muted-foreground"
      />
    </div>
  ),
)
NativeSelect.displayName = 'NativeSelect'
