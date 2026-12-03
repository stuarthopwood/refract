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
    useDeleteResidueStore.setState({ byId: {}, retrying: new Set() })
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

    it('ignores a second Retry while the first is running', async () => {
      const del = vi.fn(async () => ({ ok: true, value: undefined }))
      stubSessions({ delete: del })
      await useDeleteResidueStore.getState().retry('s1')
      await useDeleteResidueStore.getState().retry('s1')
      expect(del).toHaveBeenCalledOnce()
    })

    it('returns to the incomplete row and opens Details when the delete is refused at once', async () => {
      stubSessions({ delete: async () => ({ ok: false, error: { code: 'refused', message: 'Worktree changed' } }) })
      await useDeleteResidueStore.getState().retry('s1')
      expect(useDeleteResidueStore.getState().retrying.has('s1')).toBe(false)
      expect(useSessionsStore.getState().deletingIds.has('s1')).toBe(false)
      expect(useSessionsStore.getState().deleteDetails).toEqual({ id: 's1', message: 'Worktree changed' })
    })

    it('hands the row back to the backend residue once the delete ends again', async () => {
      stubSessions({ delete: async () => ({ ok: true, value: undefined }), deleteResidue: residueOf({ id: 's1', residue: ['conversation'] }) })
      await useDeleteResidueStore.getState().retry('s1')
      await useDeleteResidueStore.getState().deleteEnded('s1')
      expect(useDeleteResidueStore.getState().retrying.has('s1')).toBe(false)
      expect(useDeleteResidueStore.getState().byId).toEqual({ s1: ['conversation'] })
    })
  })
})
