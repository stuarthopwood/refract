import { create } from 'zustand'
import type { DeleteResidue } from '../../shared/ipc-worktree-hygiene'
import { useSessionsStore } from './sessions-store'

/**
 * What the backend says each unfinished Session delete left behind (#657). A row listed here shows
 * **Delete incomplete**; Retry puts it back to Deleting until the delete ends again.
 */
interface DeleteResidueState {
  byId: Readonly<Record<string, readonly DeleteResidue[]>>
  /** Ids whose Retry is running: the stale residue must not draw the row as incomplete meanwhile. */
  retrying: ReadonlySet<string>
  load(): Promise<void>
  /** A delete for `id` ended (done or failed): re-read what is left, then let the row follow it again. */
  deleteEnded(id: string): Promise<void>
  /** Same call as the confirmed Delete; a refusal before the removal starts goes to the Details dialog. */
  retry(id: string): Promise<void>
}

function withoutId(ids: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(ids)
  next.delete(id)
  return next
}

export const useDeleteResidueStore = create<DeleteResidueState>((set, get) => ({
  byId: {},
  retrying: new Set(),
  load: async () => {
    const result = await window.refract.sessions.deleteResidue()
    if (!result.ok) return
    set({ byId: Object.fromEntries(result.value.map((row) => [row.id, row.residue])) })
  },
  deleteEnded: async (id) => {
    await get().load()
    if (get().retrying.has(id)) set({ retrying: withoutId(get().retrying, id) })
  },
  retry: async (id) => {
    if (get().retrying.has(id)) return
    set({ retrying: new Set(get().retrying).add(id) })
    useSessionsStore.getState().markDeleting(id)
    const response = await window.refract.sessions.delete(id, { confirmed: true })
    if (response.ok) {
      useSessionsStore.getState().confirmDeleting(id)
      return
    }
    useSessionsStore.getState().clearDeleting(id)
    set({ retrying: withoutId(get().retrying, id) })
    useSessionsStore.getState().openDeleteDetails(id, response.error.message)
  }
}))

/** The residue the row names, or null when the Session has none or its Retry is running. */
export function useRowResidue(sessionId: string): readonly DeleteResidue[] | null {
  return useDeleteResidueStore((s) => (s.retrying.has(sessionId) ? null : (s.byId[sessionId] ?? null)))
}
