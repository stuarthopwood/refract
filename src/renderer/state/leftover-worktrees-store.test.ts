import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LeftoverRemoveRequest, LeftoverWorktree } from '../../shared/ipc-worktree-hygiene'
import { useLeftoverWorktreesStore } from './leftover-worktrees-store'

const leftover = (over: Partial<LeftoverWorktree> = {}): LeftoverWorktree => ({
  projectId: 'p1',
  projectName: 'refract',
  kind: 'folder',
  name: 'calm-otter',
  path: 'C:/wt/calm-otter',
  sizeBytes: 10,
  hasUncommittedWork: false,
  hasUnpushedWork: false,
  ...over
})

type Reply = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string } }

const listOf = (rows: LeftoverWorktree[], failedProjects: { projectId: string; message: string }[] = []): Reply => ({ ok: true, value: { rows, failedProjects } })

function stubApi(lists: LeftoverWorktree[][], removal: Reply = { ok: true, value: null }) {
  const remove = vi.fn(async (_request: LeftoverRemoveRequest): Promise<Reply> => removal)
  let call = 0
  const list = vi.fn(async (_refresh: boolean): Promise<Reply> => listOf(lists[Math.min(call++, lists.length - 1)] ?? []))
  vi.stubGlobal('window', { refract: { sessions: { leftoverWorktrees: list, removeLeftoverWorktree: remove } } })
  return { list, remove }
}

const state = () => useLeftoverWorktreesStore.getState()

describe('leftover-worktrees-store', () => {
  beforeEach(() => useLeftoverWorktreesStore.setState({ items: [], failedProjects: [], loaded: false, loading: false, loadError: null, pending: null, removing: false, notice: null, status: null }))
  afterEach(() => vi.unstubAllGlobals())

  it('should list the leftovers and mark the store loaded, including an empty list', async () => {
    stubApi([[]])
    await state().load()
    expect(state()).toMatchObject({ items: [], loaded: true, loading: false })
  })

  it('should pass refresh through so a rescan is asked for only on request', async () => {
    const { list } = stubApi([[leftover()]])
    await state().load()
    await state().load(true)
    expect(list.mock.calls.map((call) => call[0])).toEqual([false, true])
  })

  it('should keep the store unloaded and say why when the scan fails', async () => {
    vi.stubGlobal('window', { refract: { sessions: { leftoverWorktrees: async () => ({ ok: false, error: { code: 'internal', message: 'scan failed' } }) } } })
    await state().load()
    expect(state()).toMatchObject({ loaded: false, loading: false, loadError: 'scan failed' })
  })

  it('should let a newer scan win over a slower earlier one', async () => {
    let finishFirst: (value: unknown) => void = () => undefined
    const list = vi.fn().mockImplementationOnce(() => new Promise((done) => { finishFirst = done })).mockResolvedValueOnce(listOf([leftover({ name: 'new' })]))
    vi.stubGlobal('window', { refract: { sessions: { leftoverWorktrees: list } } })
    const first = state().load()
    await state().load(true)
    finishFirst(listOf([leftover({ name: 'old' })]))
    await first
    expect(state().items.map((item) => item.name)).toEqual(['new'])
  })

  it('should send nothing when Remove is only asked for or cancelled', () => {
    const { remove } = stubApi([[]])
    state().askRemove(leftover({ hasUncommittedWork: true }))
    expect(state().pending?.name).toBe('calm-otter')
    state().cancelRemove()
    expect(state().pending).toBeNull()
    expect(remove).not.toHaveBeenCalled()
  })

  it('should send confirmed true for work only after the confirm, then refresh the list', async () => {
    const { remove, list } = stubApi([[leftover({ hasUnpushedWork: true })], []])
    await state().load()
    state().askRemove(leftover({ hasUnpushedWork: true }))
    expect(remove).not.toHaveBeenCalled()
    await state().confirmRemove()
    expect(remove).toHaveBeenCalledWith({ projectId: 'p1', kind: 'folder', name: 'calm-otter', confirmed: true })
    expect(list).toHaveBeenLastCalledWith(true)
    expect(state()).toMatchObject({ items: [], pending: null, removing: false, notice: null })
  })

  it('should not claim a clean leftover was confirmed to lose work, so late work is refused by the backend', async () => {
    const { remove } = stubApi([[]])
    state().askRemove(leftover())
    await state().confirmRemove()
    expect(remove).toHaveBeenCalledWith(expect.objectContaining({ confirmed: false }))
  })

  it.each([
    ['not-leftover', 'calm-otter is no longer a leftover. Refresh the list.'],
    ['confirm-required', 'calm-otter holds uncommitted files. Confirm removing it to lose that work.']
  ])('should show the %s refusal and refresh the list', async (code, message) => {
    const { list } = stubApi([[leftover()]], { ok: false, error: { code, message } })
    state().askRemove(leftover())
    await state().confirmRemove()
    expect(state()).toMatchObject({ pending: null, removing: false, notice: message })
    expect(list).toHaveBeenCalledWith(true)
  })

  it('should clear an earlier refusal when the next Remove is asked for', async () => {
    stubApi([[]], { ok: false, error: { code: 'not-leftover', message: 'gone' } })
    state().askRemove(leftover())
    await state().confirmRemove()
    expect(state().notice).toBe('gone')
    state().askRemove(leftover())
    expect(state().notice).toBeNull()
  })

  it('should ignore a second confirm while a Remove is running and keep the dialog open', async () => {
    let finish: (value: Reply) => void = () => undefined
    const remove = vi.fn(() => new Promise<Reply>((done) => { finish = done }))
    vi.stubGlobal('window', { refract: { sessions: { leftoverWorktrees: async () => listOf([]), removeLeftoverWorktree: remove } } })
    state().askRemove(leftover())
    const first = state().confirmRemove()
    await state().confirmRemove()
    state().cancelRemove()
    expect(remove).toHaveBeenCalledTimes(1)
    expect(state().pending).not.toBeNull()
    finish({ ok: true, value: null })
    await first
    expect(state().pending).toBeNull()
  })

  it('should keep the dialog open until the refreshed list is in, then say what was removed', async () => {
    let finishRefresh: (value: Reply) => void = () => undefined
    const refreshed = new Promise<Reply>((done) => { finishRefresh = done })
    const list = vi.fn().mockResolvedValueOnce(listOf([leftover()])).mockReturnValueOnce(refreshed)
    vi.stubGlobal('window', { refract: { sessions: { leftoverWorktrees: list, removeLeftoverWorktree: async () => ({ ok: true, value: null }) } } })
    await state().load()
    state().askRemove(leftover())
    const done = state().confirmRemove()
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(state()).toMatchObject({ pending: expect.anything(), removing: true, status: 'Removed calm-otter' })
    finishRefresh(listOf([]))
    await done
    expect(state()).toMatchObject({ items: [], pending: null, removing: false })
  })

  it('should do nothing when confirm arrives with no pending leftover', async () => {
    const { remove, list } = stubApi([[]])
    await state().confirmRemove()
    expect(remove).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
    expect(state()).toMatchObject({ removing: false, status: null })
  })

  it('should keep the loaded list and report the error when a later scan fails', async () => {
    const list = vi.fn().mockResolvedValueOnce(listOf([leftover()], [{ projectId: 'p2', message: 'unreadable' }])).mockResolvedValueOnce({ ok: false, error: { code: 'internal', message: 'scan failed' } })
    vi.stubGlobal('window', { refract: { sessions: { leftoverWorktrees: list } } })
    await state().load()
    await state().load(true)
    expect(state()).toMatchObject({ loaded: true, loading: false, loadError: 'scan failed' })
    expect(state().items).toHaveLength(1)
    expect(state().failedProjects).toEqual([{ projectId: 'p2', message: 'unreadable' }])
  })

  it('should expose the Projects the scan could not read next to the rows it did', async () => {
    vi.stubGlobal('window', { refract: { sessions: { leftoverWorktrees: async () => listOf([leftover()], [{ projectId: 'p2', message: 'unreadable' }]) } } })
    await state().load()
    expect(state()).toMatchObject({ loaded: true, items: [leftover()], failedProjects: [{ projectId: 'p2', message: 'unreadable' }] })
  })

  it('should clear the Removed status when the next Remove is asked for', async () => {
    stubApi([[]])
    state().askRemove(leftover())
    await state().confirmRemove()
    expect(state().status).toBe('Removed calm-otter')
    state().askRemove(leftover())
    expect(state().status).toBeNull()
  })
})
