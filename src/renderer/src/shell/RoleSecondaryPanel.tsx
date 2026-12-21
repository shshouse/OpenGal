import * as React from 'react'
import {
  Activity,
  BookOpen,
  Brain,
  Compass,
  Palette,
  Plus,
  UserRound,
} from 'lucide-react'
import type { RoleCardEntry } from '@shared/types'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { ROLE_STUDIO_SECTIONS } from './sections'
import { DRAG, NO_DRAG } from './drag'

const SECTION_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  status: Activity,
  diary: BookOpen,
  trace: Compass,
  persona: UserRound,
  memory: Brain,
  transfer: Palette,
}

interface Props {
  roles: RoleCardEntry[]
  activeId: string | null
  tab: string
  onSelectTab: (tab: string) => void
  onSelectRole: (roleId: string) => void
  onCreateRole: () => void
}

export function RoleSecondaryPanel({
  roles,
  activeId,
  tab,
  onSelectTab,
  onSelectRole,
  onCreateRole,
}: Props): React.JSX.Element {
  return (
    <div className="flex h-full flex-col">
      <div style={DRAG} className="flex h-12 shrink-0 items-center justify-between pl-4 pr-2.5">
        <span className="text-[15px] font-semibold">角色档案</span>
        <button
          type="button"
          onClick={onCreateRole}
          title="新建角色"
          aria-label="新建角色"
          style={NO_DRAG}
          className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          <Plus className="size-4" />
        </button>
      </div>

      {roles.length > 0 ? (
        <div className="shrink-0 px-3 pb-2">
          <Select value={activeId ?? roles[0]?.id ?? ''} onValueChange={onSelectRole}>
            <SelectTrigger className="h-9 bg-secondary text-[13px] ring-0 focus:ring-1 focus:ring-white/15">
              <SelectValue placeholder="选择角色" />
            </SelectTrigger>
            <SelectContent>
              {roles.map((role) => (
                <SelectItem key={role.id} value={role.id} className="text-[13px]">
                  {role.displayName ?? role.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 pt-1">
        <div className="space-y-0.5">
          {ROLE_STUDIO_SECTIONS.map((section) => {
            const Icon = SECTION_ICONS[section.value] ?? Activity
            const active = tab === section.value
            return (
              <button
                key={section.value}
                type="button"
                onClick={() => onSelectTab(section.value)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13px] transition-colors',
                  active
                    ? 'bg-secondary font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground',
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
