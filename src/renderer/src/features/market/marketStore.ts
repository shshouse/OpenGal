import { create } from 'zustand'
import type { MarketListResult, MarketMod } from '@shared/types'
import { useUIStateStore } from '@/features/uiState/uiStateStore'

interface MarketState {
  data: MarketListResult | null
  loading: boolean
  error: string | null
  page: number
  sort: string
  category: string | undefined
  selected: MarketMod | null
  hydrateFromUIState: (saved?: { page: number; sort: string; category?: string }) => void
  setPage: (page: number) => void
  setSort: (sort: string) => void
  setCategory: (category: string | undefined) => void
  setSelected: (mod: MarketMod | null) => void
  fetchList: () => Promise<void>
}

let persistTimer: number | undefined
let fetchSeq = 0

function schedulePersist(page: number, sort: string, category: string | undefined): void {
  if (!useUIStateStore.getState().loaded) return
  if (persistTimer !== undefined) window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(() => {
    persistTimer = undefined
    useUIStateStore.getState().patch({ market: { page, sort, category } })
  }, 250)
}

export const useMarketStore = create<MarketState>((set, get) => ({
  data: null,
  loading: false,
  error: null,
  page: 1,
  sort: 'latest',
  category: undefined,
  selected: null,
  hydrateFromUIState: (saved) => {
    if (!saved) return
    set({
      page: saved.page ?? 1,
      sort: saved.sort ?? 'latest',
      category: saved.category,
    })
  },
  setPage: (page) => {
    const { sort, category } = get()
    set({ page })
    schedulePersist(page, sort, category)
  },
  setSort: (sort) => {
    const { category } = get()
    set({ sort, page: 1, selected: null })
    schedulePersist(1, sort, category)
  },
  setCategory: (category) => {
    const { sort } = get()
    set({ category, page: 1, selected: null })
    schedulePersist(1, sort, category)
  },
  setSelected: (selected) => set({ selected }),
  fetchList: async () => {
    const seq = ++fetchSeq
    const { page, sort, category } = get()
    set({ loading: true, error: null })
    try {
      const res = await window.opengal.market.list({ page, sort, category })
      if (seq !== fetchSeq) return
      if (res.success && res.data) {
        set({ data: res.data, loading: false, error: null })
      } else {
        set({ loading: false, error: res.error || '加载失败' })
      }
    } catch (err: unknown) {
      if (seq !== fetchSeq) return
      set({
        loading: false,
        error: err instanceof Error ? err.message : '加载失败',
      })
    }
  },
}))
