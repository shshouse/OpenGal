import * as React from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface CheckboxProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {}

export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, disabled, ...props }, ref) => (
    <input
      ref={ref}
      type="checkbox"
      disabled={disabled}
      className={cn(
        'peer relative size-4 shrink-0 appearance-none rounded-[5px] bg-secondary ring-1 ring-inset ring-white/15',
        'transition-[background-color,box-shadow]',
        'hover:ring-white/30',
        'checked:bg-foreground checked:ring-foreground',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/65 focus-visible:ring-offset-1 focus-visible:ring-offset-background',
        'disabled:cursor-not-allowed disabled:opacity-45',
        className,
      )}
      {...props}
    />
  ),
)
Checkbox.displayName = 'Checkbox'

export function CheckboxIndicator({ className }: { className?: string }) {
  return (
    <Check
      strokeWidth={2.75}
      aria-hidden
      className={cn(
        'pointer-events-none absolute left-1/2 top-1/2 size-3 -translate-x-1/2 -translate-y-1/2',
        'text-background opacity-0 transition-opacity duration-100',
        'peer-checked:opacity-100',
        className,
      )}
    />
  )
}
