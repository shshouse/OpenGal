import { create } from 'zustand'
import { LOG_LEVELS, type LogEntry, type LogLevel } from '@shared/app/log'
import type { LogsViewState } from '@shared/ui/uiState'
import { useUIStateStore } from '@/features/uiState/uiStateStore'

export const ALL_SOURCES = '__all__'
export const LEVEL_ORDER: LogLevel[] = ['error', 'warn', 'info', 'debug']

export const LEVEL_META: Record<LogLevel, { label: string; short: string; text: string; dot: string }> = {
  error: { label: '错误', short: 'ERR', text: 'text-red-400', dot: 'bg-red-400' },
  warn: { label: '警告', short: 'WARN', text: 'text-amber-400', dot: 'bg-amber-400' },
  info: { label: '信息', short: 'INFO', text: 'text-foreground', dot: 'bg-foreground/45' },
  debug: { label: '调试', short: 'DBG', text: 'text-muted-foreground', dot: 'bg-muted-foreground/40' },
}

export interface LogFilterStats {
  base: LogEntry[]
  counts: Record<LogLevel, number>
  filtered: LogEntry[]
  sources: Array<[string, number]>
}

export function computeLogFilterStats(
  entries: readonly LogEntry[],
  levels: ReadonlySet<LogLevel>,
  source: string,
  query: string,
): LogFilterStats {
  const q = query.trim().toLowerCase()
  const base = entries.filter((e) => {
    if (source !== ALL_SOURCES && e.source !== source) return false
    if (!q) return true
    return (
      e.source.toLowerCase().includes(q) ||
      e.message.toLowerCase().includes(q) ||
      (e.details ?? '').toLowerCase().includes(q)
    )
  })

  const counts: Record<LogLevel, number> = { debug: 0, info: 0, warn: 0, error: 0 }
  for (const e of base) counts[e.level] += 1

  const filtered = base
    .filter((e) => levels.has(e.level))
    .sort((a, b) => b.timestamp - a.timestamp)

  const map = new Map<string, number>()
  for (const e of entries) map.set(e.source, (map.get(e.source) ?? 0) + 1)
  const sources = [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))

  return { base, counts, filtered, sources }
}

interface LogsFilterState {
  levels: Set<LogLevel>
  source: string
  query: string
  following: boolean
  restored: boolean
  hydrateFromUIState: (saved?: LogsViewState) => void
  toggleLevel: (level: LogLevel) => void
  selectAllLevels: () => void
  onlyErrorLevel: () => void
  setSource: (source: string) => void
  setQuery: (query: string) => void
  setFollowing: (following: boolean) => void
  resetFilters: () => void
}

let persistTimer: number | undefined

function schedulePersist(state: Pick<LogsFilterState, 'levels' | 'source' | 'query' | 'following'>): void {
  if (!useUIStateStore.getState().loaded) return
  if (persistTimer !== undefined) window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(() => {
    persistTimer = undefined
    useUIStateStore.getState().patch({
      logs: {
        levels: [...state.levels],
        source: state.source,
        query: state.query,
        following: state.following,
      },
    })
  }, 300)
}

export const useLogsFilterStore = create<LogsFilterState>((set, get) => ({
  levels: new Set<LogLevel>(LOG_LEVELS),
  source: ALL_SOURCES,
  query: '',
  following: true,
  restored: false,
  hydrateFromUIState: (saved) => {
    if (get().restored || !saved) return
    set({
      restored: true,
      levels: saved.levels ? new Set(saved.levels as LogLevel[]) : new Set<LogLevel>(LOG_LEVELS),
      source: saved.source ?? ALL_SOURCES,
      query: saved.query ?? '',
      following: saved.following ?? true,
    })
  },
  toggleLevel: (level) => {
    const next = new Set(get().levels)
    if (next.has(level)) next.delete(level)
    else next.add(level)
    set({ levels: next })
    schedulePersist({ ...get(), levels: next })
  },
  selectAllLevels: () => {
    const next = new Set<LogLevel>(LOG_LEVELS)
    set({ levels: next })
    schedulePersist({ ...get(), levels: next })
  },
  onlyErrorLevel: () => {
    const next = new Set<LogLevel>(['error'])
    set({ levels: next })
    schedulePersist({ ...get(), levels: next })
  },
  setSource: (source) => {
    set({ source })
    schedulePersist({ ...get(), source })
  },
  setQuery: (query) => {
    set({ query })
    schedulePersist({ ...get(), query })
  },
  setFollowing: (following) => {
    set({ following })
    schedulePersist({ ...get(), following })
  },
  resetFilters: () => {
    const levels = new Set<LogLevel>(LOG_LEVELS)
    set({ levels, source: ALL_SOURCES, query: '' })
    schedulePersist({ ...get(), levels, source: ALL_SOURCES, query: '' })
  },
}))
