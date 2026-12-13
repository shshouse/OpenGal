import * as React from 'react'
import {
  Brain,
  Gamepad2,
  Mic,
  Monitor,
  Puzzle,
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
      <div
        style={DRAG}
        className="flex h-12 shrink-0 items-center border-b px-3"
      >
        <span className="text-xs font-semibold">设置</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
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
                  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs transition-colors',
                  active
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{section.label}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
