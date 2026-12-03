import { create } from 'zustand'
import type { LeftoverScanFailure, LeftoverWorktree } from '../../shared/ipc-worktree-hygiene'

interface LeftoverWorktreesState {
  items: readonly LeftoverWorktree[]
  /** Projects the scan could not read: their leftovers are unknown, so "none left" must not be claimed. */
  failedProjects: readonly LeftoverScanFailure[]
  /** False until the first list settles, so the empty message never shows before the scan answered. */
  loaded: boolean
  loading: boolean
  loadError: string | null
  /** The leftover whose Remove confirm is open; nothing is sent until it is confirmed. */
  pending: LeftoverWorktree | null
  removing: boolean
  /** Why the last Remove did not happen; cleared by the next Remove. */
  notice: string | null
  /** What the last Remove did, for the group's polite live region; cleared by the next Remove. */
  status: string | null
  load(refresh?: boolean): Promise<void>
  askRemove(leftover: LeftoverWorktree): void
  cancelRemove(): void
  confirmRemove(): Promise<void>
}

// A slower earlier scan must not overwrite the list of a newer one.
let latestLoad = 0

export const useLeftoverWorktreesStore = create<LeftoverWorktreesState>((set, get) => ({
  items: [],
  failedProjects: [],
  loaded: false,
  loading: false,
  loadError: null,
  pending: null,
  removing: false,
  notice: null,
  status: null,
  load: async (refresh = false) => {
    const ticket = ++latestLoad
    set({ loading: true })
    const result = await window.refract.sessions.leftoverWorktrees(refresh)
    if (ticket !== latestLoad) return
    if (!result.ok) {
      set({ loading: false, loadError: result.error.message })
      return
    }
    set({ items: result.value.rows, failedProjects: result.value.failedProjects, loaded: true, loading: false, loadError: null })
  },
  askRemove: (leftover) => set({ pending: leftover, notice: null, status: null }),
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
    set({ notice: result.ok ? null : result.error.message, status: result.ok ? `Removed ${pending.name}` : null })
    // The dialog stays open (busy) until the list is fresh, so focus never has to land on a row that is about to go.
    await get().load(true)
    set({ pending: null, removing: false })
  }
}))
