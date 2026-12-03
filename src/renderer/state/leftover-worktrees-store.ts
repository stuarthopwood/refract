import { create } from 'zustand'
import type { LeftoverWorktree } from '../../shared/ipc-worktree-hygiene'

interface LeftoverWorktreesState {
  items: readonly LeftoverWorktree[]
  /** False until the first list settles, so the empty message never shows before the scan answered. */
  loaded: boolean
  loading: boolean
  loadError: string | null
  /** The leftover whose Remove confirm is open; nothing is sent until it is confirmed. */
  pending: LeftoverWorktree | null
  removing: boolean
  /** Why the last Remove did not happen; cleared by the next Remove. */
  notice: string | null
  load(refresh?: boolean): Promise<void>
  askRemove(leftover: LeftoverWorktree): void
  cancelRemove(): void
  confirmRemove(): Promise<void>
}

// A slower earlier scan must not overwrite the list of a newer one.
let latestLoad = 0

export const useLeftoverWorktreesStore = create<LeftoverWorktreesState>((set, get) => ({
  items: [],
  loaded: false,
  loading: false,
  loadError: null,
  pending: null,
  removing: false,
  notice: null,
  load: async (refresh = false) => {
    const ticket = ++latestLoad
    set({ loading: true })
    const result = await window.refract.sessions.leftoverWorktrees(refresh)
    if (ticket !== latestLoad) return
    if (!result.ok) {
      set({ loading: false, loadError: result.error.message })
      return
    }
    set({ items: result.value, loaded: true, loading: false, loadError: null })
  },
  askRemove: (leftover) => set({ pending: leftover, notice: null }),
  cancelRemove: () => {
    if (!get().removing) set({ pending: null })
  },
  confirmRemove: async () => {
    const { pending, removing } = get()
    if (!pending || removing) return
    set({ removing: true })
    // A clean leftover sends `confirmed: false`: if work appeared after the list was read, the backend
    // refuses instead of deleting work this dialog never showed.
    const result = await window.refract.sessions.removeLeftoverWorktree({
      projectId: pending.projectId,
      kind: pending.kind,
      name: pending.name,
      confirmed: pending.hasUncommittedWork || pending.hasUnpushedWork
    })
    set({ pending: null, removing: false, notice: result.ok ? null : result.error.message })
    await get().load(true)
  }
}))
