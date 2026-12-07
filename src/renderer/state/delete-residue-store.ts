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
  /** Ids whose last Retry ended with residue still left, so the row can say it failed again. */
  failedAgain: ReadonlySet<string>
  load(): Promise<void>
  /** A delete for `id` ended (done or failed): re-read what is left, then let the row follow it again. */
  deleteEnded(id: string): Promise<void>
  /** The Details dialog's confirmed delete for a row with residue was accepted: it is retrying like a Retry. */
  deleteAccepted(id: string): void
  /**
   * Re-runs the delete. A row holding uncommitted work to confirm, or a retry the backend refuses for
   * more work than was confirmed, reopens the Delete dialog so the developer sees fresh counts first.
   */
  retry(id: string): Promise<void>
}

export const NEEDS_CONFIRM_MESSAGE = 'This Session has work Delete has not confirmed losing. Check it below, then choose Delete.'

function withId(ids: ReadonlySet<string>, id: string): Set<string> {
  return new Set(ids).add(id)
}

function withoutId(ids: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(ids)
  next.delete(id)
  return next
}

export const useDeleteResidueStore = create<DeleteResidueState>((set, get) => ({
  byId: {},
  retrying: new Set(),
  failedAgain: new Set(),
  load: async () => {
    const result = await window.refract.sessions.deleteResidue()
    if (!result.ok) return
    set({ byId: Object.fromEntries(result.value.map((row) => [row.id, row.residue])) })
  },
  deleteEnded: async (id) => {
    const wasRetrying = get().retrying.has(id)
    await get().load()
    const stillIncomplete = (get().byId[id]?.length ?? 0) > 0
    // A failed-again mark outlives a plain refresh: only a finished delete or a new Retry clears it.
    if (!wasRetrying && stillIncomplete) return
    set({
      retrying: withoutId(get().retrying, id),
      failedAgain: wasRetrying && stillIncomplete ? withId(get().failedAgain, id) : withoutId(get().failedAgain, id)
    })
  },
  deleteAccepted: (id) => {
    const { byId, retrying, failedAgain } = get()
    if (!byId[id]?.length || retrying.has(id)) return
    set({ retrying: withId(retrying, id), failedAgain: withoutId(failedAgain, id) })
  },
  retry: async (id) => {
    if (get().retrying.has(id)) return
    if (get().byId[id]?.includes('needs-confirm')) {
      useSessionsStore.getState().openDeleteDetails(id, NEEDS_CONFIRM_MESSAGE, true)
      return
    }
    set({ retrying: withId(get().retrying, id), failedAgain: withoutId(get().failedAgain, id) })
    useSessionsStore.getState().markDeleting(id)
    const response = await window.refract.sessions.delete(id, { confirmed: true })
    if (response.ok) {
      useSessionsStore.getState().confirmDeleting(id)
      return
    }
    useSessionsStore.getState().clearDeleting(id)
    const reconfirm = response.error.code === 'confirm-required'
    set({
      retrying: withoutId(get().retrying, id),
      failedAgain: reconfirm ? get().failedAgain : withId(get().failedAgain, id)
    })
    useSessionsStore.getState().openDeleteDetails(id, response.error.message, reconfirm)
  }
}))

/** The residue the row names, or null when the Session has none or its Retry is running. */
export function useRowResidue(sessionId: string): readonly DeleteResidue[] | null {
  return useDeleteResidueStore((s) => (s.retrying.has(sessionId) ? null : (s.byId[sessionId] ?? null)))
}

/** Whether this row's Retry is running, so its Retry button stays and reads busy. */
export function useRowRetrying(sessionId: string): boolean {
  return useDeleteResidueStore((s) => s.retrying.has(sessionId))
}

/** Whether this row's last Retry ended with the delete still incomplete. */
export function useRowFailedAgain(sessionId: string): boolean {
  return useDeleteResidueStore((s) => s.failedAgain.has(sessionId))
}
