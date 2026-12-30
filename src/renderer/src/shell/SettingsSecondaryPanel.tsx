import * as React from 'react'
import {
  Brain,
  Gamepad2,
  Mic,
  Monitor,
  Puzzle,
  Shield,
  Sparkles,
  Users,
  Volume2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { SETTINGS_SECTIONS } from './sections'
import { DRAG } from './drag'

const SECTION_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  role: Users,
  display: Monitor,
  llm: Sparkles,
  tts: Volume2,
  asr: Mic,
  permissions: Shield,
  plugins: Puzzle,
  memory: Brain,
  environment: Gamepad2,
}

interface Props {
  tab: string
  onSelectTab: (tab: string) => void
}

export function SettingsSecondaryPanel({ tab, onSelectTab }: Props): React.JSX.Element {
  return (
    <div className="flex h-full flex-col">
      <div style={DRAG} className="flex h-12 shrink-0 items-center border-b border-border px-3.5">
        <span className="text-[13px] font-semibold tracking-tight">设置</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 pt-2">
        <div className="space-y-0.5">
          {SETTINGS_SECTIONS.map((section) => {
            const Icon = SECTION_ICONS[section.value] ?? Users
            const active = tab === section.value
            return (
              <button
                key={section.value}
                type="button"
                onClick={() => onSelectTab(section.value)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-md border px-2.5 py-1.5 text-left text-[13px] transition-colors',
                  active
                    ? 'border-border bg-accent/80 font-medium text-foreground shadow-surface'
                    : 'border-transparent text-muted-foreground hover:bg-secondary/75 hover:text-foreground',
                )}
              >
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{section.label}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
