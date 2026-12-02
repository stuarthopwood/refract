// Spec 124 FR-021 (#1888): an agent-driven stage or unstage returns once git answers; the
// follow-up reload still runs but is not awaited. The panel's own path keeps awaiting it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_GROUP_OPEN, useGitChangesStore } from './git-changes-store'

const never = new Promise<never>(() => {})
const list = vi.fn()
const stage = vi.fn()
const discard = vi.fn()

beforeEach(() => {
  useGitChangesStore.setState({ bySession: {} })
  list.mockReset().mockReturnValue(never)
  stage.mockReset().mockResolvedValue({ ok: true, value: undefined })
  discard.mockReset().mockResolvedValue({ ok: true, value: undefined })
  ;(globalThis as unknown as { window: unknown }).window = { refract: { gitChanges: { list, stage, discard } } }
})

describe('useGitChangesStore.stage', () => {
  // The reload in flight is module state keyed by Session, so each test uses its own.
  it('returns without waiting for the reload when awaitRefresh is false, and still starts it', async () => {
    const result = await useGitChangesStore.getState().stage('no-wait', ['a.txt'], { awaitRefresh: false })
    expect(result.ok).toBe(true)
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('waits for the reload by default', async () => {
    let release: (value: unknown) => void = () => {}
    list.mockReturnValue(new Promise((resolve) => (release = resolve)))
    let settled = false
    const pending = useGitChangesStore.getState().stage('waits', ['a.txt']).then(() => {
      settled = true
    })
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1))
    expect(settled).toBe(false)
    release({ ok: true, value: { snapshot: null } })
    await pending
    expect(settled).toBe(true)
  })
})

// #1839 FR-323: discard is destructive, so the store sends exactly the chosen file paths and nothing else.
describe('useGitChangesStore.discard', () => {
  it('sends_the_group_and_exactly_the_chosen_paths_then_reloads', async () => {
    const result = await useGitChangesStore.getState().discard('discards', 'changes', ['a.txt', 'src/b.ts'], { awaitRefresh: false })
    expect(result.ok).toBe(true)
    expect(discard).toHaveBeenCalledExactlyOnceWith('discards', 'changes', ['a.txt', 'src/b.ts'])
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('does_nothing_for_an_empty_choice', async () => {
    await useGitChangesStore.getState().discard('empty', 'untracked', [])
    expect(discard).not.toHaveBeenCalled()
  })

  it('records_the_failure_and_does_not_reload', async () => {
    discard.mockResolvedValue({ ok: false, error: { code: 'git-failed', message: 'locked' } })
    useGitChangesStore.setState({ bySession: { failing: { snapshot: null, loading: false, loadError: null, actionError: null } } })
    const result = await useGitChangesStore.getState().discard('failing', 'staged', ['a.txt'])
    expect(result.ok).toBe(false)
    expect(useGitChangesStore.getState().bySession.failing?.actionError).toBe('locked')
    expect(list).not.toHaveBeenCalled()
  })
})

describe('useGitChangesStore folder open state', () => {
  beforeEach(() => useGitChangesStore.setState({ folderOpenBySession: {} }))

  it('keeps_a_collapsed_folder_per_session_and_defaults_to_open', () => {
    useGitChangesStore.getState().setFolderOpen('s1', 'changes\0src', false)
    expect(useGitChangesStore.getState().folderOpenBySession.s1?.['changes\0src']).toBe(false)
    expect(useGitChangesStore.getState().folderOpenBySession.s2).toBeUndefined()
    useGitChangesStore.getState().setFolderOpen('s2', 'changes\0src', true)
    expect(useGitChangesStore.getState().folderOpenBySession.s2).toBeUndefined()
  })

  it('prunes_folder_state_with_the_rest_of_the_session_ui', () => {
    useGitChangesStore.getState().setFolderOpen('gone', 'changes\0src', false)
    useGitChangesStore.getState().pruneSessionUi(new Set())
    expect(useGitChangesStore.getState().folderOpenBySession).toEqual({})
  })
})

// #2075 FR-028: switching tabs unmounts the panel, whose last-watcher cleanup calls `forgetSession`.
describe('useGitChangesStore group open state', () => {
  beforeEach(() => useGitChangesStore.setState({ groupOpenBySession: {}, commitDraftsBySession: {} }))

  it('starts every group open', () => {
    expect(useGitChangesStore.getState().groupOpenBySession.s1 ?? DEFAULT_GROUP_OPEN).toEqual({ conflicts: true, staged: true, changes: true, untracked: true })
  })

  it('keeps a collapsed group across a panel unmount and remount', () => {
    useGitChangesStore.getState().setGroupOpen('s1', 'staged', false)
    useGitChangesStore.getState().forgetSession('s1')
    expect(useGitChangesStore.getState().groupOpenBySession.s1).toEqual({ ...DEFAULT_GROUP_OPEN, staged: false })
  })

  it('keeps each Session apart', () => {
    useGitChangesStore.getState().setGroupOpen('s1', 'staged', false)
    expect(useGitChangesStore.getState().groupOpenBySession.s2).toBeUndefined()
  })

  it('does not touch the shared default when a group changes', () => {
    useGitChangesStore.getState().setGroupOpen('s1', 'changes', false)
    expect(DEFAULT_GROUP_OPEN.changes).toBe(true)
  })

  it('prunes group state and commit drafts of Sessions not kept, and returns the same state when nothing goes', () => {
    useGitChangesStore.getState().setGroupOpen('keep', 'staged', false)
    useGitChangesStore.getState().setGroupOpen('gone', 'staged', false)
    useGitChangesStore.getState().setCommitDraft('gone', { subject: 's', body: 'b' })
    useGitChangesStore.getState().pruneSessionUi(new Set(['keep']))
    expect(Object.keys(useGitChangesStore.getState().groupOpenBySession)).toEqual(['keep'])
    expect(useGitChangesStore.getState().commitDraftsBySession).toEqual({})
    const before = useGitChangesStore.getState()
    before.pruneSessionUi(new Set(['keep']))
    expect(useGitChangesStore.getState()).toBe(before)
  })
})
