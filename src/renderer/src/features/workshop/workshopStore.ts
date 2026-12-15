import { create } from 'zustand'
import type { WorkshopDraft } from '@shared/extension/workshop'

interface WorkshopState {
  drafts: WorkshopDraft[]
  activeDraftId: string | null
  isCreatingNew: boolean
  query: string
  setQuery: (query: string) => void
  loadDrafts: () => Promise<void>
  selectDraft: (draftId: string) => void
  startNewDraft: () => void
  syncSavedDraft: (draft: WorkshopDraft) => void
  removeDraft: (draftId: string) => void
}

function upsertDraft(drafts: WorkshopDraft[], updated: WorkshopDraft): WorkshopDraft[] {
  const rest = drafts.filter((d) => d.draftId !== updated.draftId)
  return [updated, ...rest]
}

export const useWorkshopStore = create<WorkshopState>((set, get) => ({
  drafts: [],
  activeDraftId: null,
  isCreatingNew: false,
  query: '',
  setQuery: (query) => set({ query }),
  loadDrafts: async () => {
    const res = await window.opengal.workshop?.list?.()
    if (!res?.success || !res.data) return
    const list = res.data
    const { activeDraftId, isCreatingNew } = get()
    const stillExists = activeDraftId ? list.some((d) => d.draftId === activeDraftId) : false
    const nextActive = stillExists
      ? activeDraftId
      : !isCreatingNew
        ? (list[0]?.draftId ?? null)
        : null
    set({ drafts: list, activeDraftId: nextActive })
  },
  selectDraft: (draftId) => set({ activeDraftId: draftId, isCreatingNew: false }),
  startNewDraft: () => set({ activeDraftId: null, isCreatingNew: true }),
  syncSavedDraft: (draft) =>
    set((state) => ({
      drafts: upsertDraft(state.drafts, draft),
      activeDraftId: draft.draftId,
      isCreatingNew: false,
    })),
  removeDraft: (draftId) =>
    set((state) => {
      const nextDrafts = state.drafts.filter((d) => d.draftId !== draftId)
      const nextActive =
        state.activeDraftId === draftId ? (nextDrafts[0]?.draftId ?? null) : state.activeDraftId
      return {
        drafts: nextDrafts,
        activeDraftId: nextActive,
        isCreatingNew: nextDrafts.length === 0,
      }
    }),
}))

export function bindWorkshopUpdates(): () => void {
  const subscribe = window.opengal.workshop?.onUpdated
  if (!subscribe) return () => {}
  return subscribe((updated) => {
    useWorkshopStore.setState((state) => ({
      drafts: upsertDraft(state.drafts, updated),
      ...(state.activeDraftId === updated.draftId ? { isCreatingNew: false } : {}),
    }))
  })
}
