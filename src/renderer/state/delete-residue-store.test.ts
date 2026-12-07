import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDeleteResidueStore } from './delete-residue-store'
import { useSessionsStore } from './sessions-store'

type Api = { deleteResidue?: () => Promise<unknown>; delete?: (id: string, options: unknown) => Promise<unknown> }

function stubSessions(api: Api): void {
  vi.stubGlobal('window', { refract: { sessions: api } })
}

const residueOf = (...rows: { id: string; residue: string[] }[]) => async () => ({ ok: true, value: rows })

describe('delete-residue-store', () => {
  beforeEach(() => {
    useDeleteResidueStore.setState({ byId: {}, retrying: new Set(), failedAgain: new Set() })
    useSessionsStore.setState({ deletingIds: new Set(), deleteDetails: null })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('keys the rows the backend lists by Session id', async () => {
    stubSessions({ deleteResidue: residueOf({ id: 's1', residue: ['worktree', 'branch'] }, { id: 's2', residue: ['held'] }) })
    await useDeleteResidueStore.getState().load()
    expect(useDeleteResidueStore.getState().byId).toEqual({ s1: ['worktree', 'branch'], s2: ['held'] })
  })

  it('keeps what it knew when the read fails, so a hiccup does not hide an incomplete row', async () => {
    useDeleteResidueStore.setState({ byId: { s1: ['branch'] } })
    stubSessions({ deleteResidue: async () => ({ ok: false, error: { code: 'internal', message: 'no' } }) })
    await useDeleteResidueStore.getState().load()
    expect(useDeleteResidueStore.getState().byId).toEqual({ s1: ['branch'] })
  })

  it('drops a Session from the map once a re-read no longer lists it', async () => {
    useDeleteResidueStore.setState({ byId: { s1: ['branch'] } })
    stubSessions({ deleteResidue: residueOf() })
    await useDeleteResidueStore.getState().deleteEnded('s1')
    expect(useDeleteResidueStore.getState().byId).toEqual({})
  })

  describe('retry', () => {
    it('sends the confirmed delete and shows the row as deleting while it runs', async () => {
      const del = vi.fn(async () => ({ ok: true, value: undefined }))
      stubSessions({ delete: del })
      useDeleteResidueStore.setState({ byId: { s1: ['worktree'] } })
      await useDeleteResidueStore.getState().retry('s1')
      expect(del).toHaveBeenCalledExactlyOnceWith('s1', { confirmed: true })
      expect(useSessionsStore.getState().deletingIds.has('s1')).toBe(true)
      expect(useDeleteResidueStore.getState().retrying.has('s1')).toBe(true)
    })

    it('ignores a second Retry fired while the first is still awaiting the backend', async () => {
      let resolve: (value: unknown) => void = () => {}
      const pending = new Promise((r) => (resolve = r))
      const del = vi.fn(() => pending)
      stubSessions({ delete: del })
      const first = useDeleteResidueStore.getState().retry('s1')
      const second = useDeleteResidueStore.getState().retry('s1')
      resolve({ ok: true, value: undefined })
      await Promise.all([first, second])
      expect(del).toHaveBeenCalledOnce()
    })

    it('returns to the incomplete row, marks it failed again, and opens Details when refused at once', async () => {
      stubSessions({ delete: async () => ({ ok: false, error: { code: 'refused', message: 'Worktree changed' } }) })
      await useDeleteResidueStore.getState().retry('s1')
      expect(useDeleteResidueStore.getState().retrying.has('s1')).toBe(false)
      expect(useDeleteResidueStore.getState().failedAgain.has('s1')).toBe(true)
      expect(useSessionsStore.getState().deletingIds.has('s1')).toBe(false)
      expect(useSessionsStore.getState().deleteDetails).toEqual({ id: 's1', message: 'Worktree changed' })
    })

    it('hands the row back to the backend residue and marks it failed again when the delete ends incomplete', async () => {
      stubSessions({ delete: async () => ({ ok: true, value: undefined }), deleteResidue: residueOf({ id: 's1', residue: ['conversation'] }) })
      await useDeleteResidueStore.getState().retry('s1')
      await useDeleteResidueStore.getState().deleteEnded('s1')
      expect(useDeleteResidueStore.getState().retrying.has('s1')).toBe(false)
      expect(useDeleteResidueStore.getState().failedAgain.has('s1')).toBe(true)
      expect(useDeleteResidueStore.getState().byId).toEqual({ s1: ['conversation'] })
    })

    it('keeps the failed-again mark across a later refresh of a row that was not retrying', async () => {
      stubSessions({ deleteResidue: residueOf({ id: 's1', residue: ['conversation'] }) })
      useDeleteResidueStore.setState({ failedAgain: new Set(['s1']) })
      await useDeleteResidueStore.getState().deleteEnded('s1')
      expect(useDeleteResidueStore.getState().failedAgain.has('s1')).toBe(true)
    })

    it('clears the failed-again mark when a new Retry starts', async () => {
      stubSessions({ delete: async () => ({ ok: true, value: undefined }) })
      useDeleteResidueStore.setState({ failedAgain: new Set(['s1']) })
      await useDeleteResidueStore.getState().retry('s1')
      expect(useDeleteResidueStore.getState().failedAgain.has('s1')).toBe(false)
    })
  })

  describe('retry of work the developer was not shown', () => {
    it('reopens the Delete dialog for a needs-confirm row instead of sending confirmed: true', async () => {
      const del = vi.fn(async () => ({ ok: true, value: undefined }))
      stubSessions({ delete: del })
      useDeleteResidueStore.setState({ byId: { s1: ['worktree', 'needs-confirm'] } })
      await useDeleteResidueStore.getState().retry('s1')
      expect(del).not.toHaveBeenCalled()
      expect(useSessionsStore.getState().deleteDetails).toMatchObject({ id: 's1', reconfirm: true })
      expect(useDeleteResidueStore.getState().retrying.has('s1')).toBe(false)
      expect(useSessionsStore.getState().deletingIds.has('s1')).toBe(false)
    })

    it('reopens the Delete dialog when a Retry is refused with confirm-required, without a failed-again mark', async () => {
      stubSessions({ delete: async () => ({ ok: false, error: { code: 'confirm-required', message: 'More than you confirmed' } }) })
      useDeleteResidueStore.setState({ byId: { s1: ['branch'] } })
      await useDeleteResidueStore.getState().retry('s1')
      expect(useSessionsStore.getState().deleteDetails).toEqual({ id: 's1', message: 'More than you confirmed', reconfirm: true })
      expect(useDeleteResidueStore.getState().retrying.has('s1')).toBe(false)
      expect(useDeleteResidueStore.getState().failedAgain.has('s1')).toBe(false)
    })

    it('shows a row as retrying once the reopened dialog sends its confirmed delete', () => {
      useDeleteResidueStore.setState({ byId: { s1: ['needs-confirm'] } })
      useDeleteResidueStore.getState().deleteAccepted('s1')
      expect(useDeleteResidueStore.getState().retrying.has('s1')).toBe(true)
    })

    it('leaves a row with no residue alone when a dialog delete is accepted', () => {
      useDeleteResidueStore.getState().deleteAccepted('s1')
      expect(useDeleteResidueStore.getState().retrying.has('s1')).toBe(false)
    })
  })
})
