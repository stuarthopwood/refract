import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChecklistUpdatePayload } from '../../shared/ipc-checklist'
import { makeChecklist } from '../features/right-pane/checklist/checklist-fixtures'
import { initChecklistSubscription } from './checklist-subscription'
import { useSessionsStore } from './sessions-store'
import { selectSessionChecklist, useChecklistStore } from './checklist-store'
import { useDocumentTabsStore } from './document-tabs-store'
import { useRightPaneStore } from './right-pane-store'
import { useSplitStore } from './split-store'

const get = vi.fn()
let emit: (payload: ChecklistUpdatePayload) => void = () => {}
let dispose: () => void = () => {}

const send = (sessionId: string, opened?: true) => emit({ sessionId, checklist: makeChecklist(), by: 'agent', opened })
const pane = () => useRightPaneStore.getState()

beforeEach(() => {
  useChecklistStore.setState({ bySession: {}, revealRequest: null })
  useDocumentTabsStore.setState({ bySession: {} })
  useSplitStore.setState({ paneSessionIds: ['s1'], focusedIndex: 0 })
  useRightPaneStore.setState({ open: false, openPanelIds: [], activePanelId: null, suppressNextContentFocus: false })
  get.mockReset().mockResolvedValue({ ok: true, value: { checklist: null, toolUnavailable: false } })
  vi.stubGlobal('window', {
    refract: {
      checklist: {
        get,
        onUpdate: (handler: (payload: ChecklistUpdatePayload) => void) => {
          emit = handler
          return () => {}
        }
      }
    }
  })
  dispose = initChecklistSubscription()
})

afterEach(() => dispose())

describe('initChecklistSubscription', () => {
  it('auto_opens_for_front_session', () => {
    send('s1', true)
    expect(pane().openPanelIds).toEqual(['checklist'])
    expect(pane().activePanelId).toBe('checklist')
    // Opened without stealing focus from whatever the developer is typing in.
    expect(pane().suppressNextContentFocus).toBe(true)
  })

  it('does_not_open_for_background_session', () => {
    send('other', true)
    expect(pane().openPanelIds).toEqual([])
    expect(selectSessionChecklist(useChecklistStore.getState(), 'other').checklist).not.toBeNull()
  })

  it('does_not_open_when_not_opened', () => {
    send('s1')
    expect(pane().openPanelIds).toEqual([])
    expect(selectSessionChecklist(useChecklistStore.getState(), 's1').checklist).not.toBeNull()
  })

  it('already_open_keeps_active_tab_and_document_tab', () => {
    const { id } = useDocumentTabsStore.getState().openDocumentTab('s1', { kind: 'file', path: 'a.ts' }, { activate: true })
    useRightPaneStore.setState({ open: true, openPanelIds: ['checklist', 'git-changes'], activePanelId: 'git-changes' })
    send('s1', true)
    expect(pane().activePanelId).toBe('git-changes')
    expect(useDocumentTabsStore.getState().bySession.s1?.activeId).toBe(id)
  })

  it('hydrates_on_front_change', () => {
    expect(get).toHaveBeenCalledWith('s1')
    useSplitStore.setState({ paneSessionIds: ['s1', 's2'], focusedIndex: 1 })
    expect(get).toHaveBeenLastCalledWith('s2')
    // A change that leaves the front Session alone must not refetch.
    get.mockClear()
    useSplitStore.setState({ dividerPercent: 40 })
    expect(get).not.toHaveBeenCalled()
  })

  it('refetches_the_front_session_when_its_status_changes', () => {
    // A launch registers host tools after the first hydrate, so a refusal only shows on a later fetch.
    useSessionsStore.setState({ sessions: [{ id: 's1', status: 'starting' } as never] })
    get.mockClear()
    useSessionsStore.setState({ sessions: [{ id: 's1', status: 'idle' } as never] })
    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith('s1')
    // Same status again, or another Session's change, must not refetch.
    useSessionsStore.setState({ sessions: [{ id: 's1', status: 'idle' } as never, { id: 's2', status: 'idle' } as never] })
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('a_front_change_is_not_refetched_again_by_the_status_subscription', () => {
    useSessionsStore.setState({ sessions: [{ id: 's1', status: 'idle' } as never, { id: 's2', status: 'idle' } as never] })
    get.mockClear()
    useSplitStore.setState({ paneSessionIds: ['s1', 's2'], focusedIndex: 1 })
    useSessionsStore.setState({ sessions: [{ id: 's1', status: 'idle' } as never, { id: 's2', status: 'idle' } as never] })
    expect(get).toHaveBeenCalledTimes(1)
    // The front Session changed and its status was recorded by that fetch, so an unrelated list change adds none.
    useSessionsStore.setState({ sessions: [{ id: 's1', status: 'idle' } as never, { id: 's2', status: 'idle' } as never, { id: 's3', status: 'idle' } as never] })
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('a_rejected_stale_payload_does_not_open_the_panel', () => {
    emit({ sessionId: 's1', checklist: makeChecklist({ rev: 5 }), by: 'agent' })
    emit({ sessionId: 's1', checklist: makeChecklist({ rev: 2 }), by: 'agent', opened: true })
    expect(pane().openPanelIds).toEqual([])
  })

  describe('a_session_that_leaves_its_tree', () => {
    const director = (mode: string) => ({ id: 'd', workingMode: mode, directorTree: mode === 'director' || mode === 'away' }) as never
    const manager = (parentSessionId?: string) => ({ id: 'm1', parentSessionId }) as never
    const own = (overrides = {}) => get.mockResolvedValue({ ok: true, value: { checklist: makeChecklist({ id: 'own', ...overrides }), toolUnavailable: false } })
    const read = () => selectSessionChecklist(useChecklistStore.getState(), 'm1').checklist
    // The Rust fan-out sends the home list to every member, so a Manager holds the tree's list under its own id.

    beforeEach(() => {
      useSessionsStore.setState({ sessions: [director('director'), manager('d')] })
      emit({ sessionId: 'm1', checklist: makeChecklist({ id: 'tree', rev: 9 }), by: 'agent' })
    })

    it('refetches_its_own_list_when_the_director_leaves_director_mode', async () => {
      own({ rev: 1 })
      useSessionsStore.setState({ sessions: [director('interactive'), manager('d')] })
      await vi.waitFor(() => expect(read()?.id).toBe('own'))
    })

    it('shows_no_list_when_it_has_none_of_its_own', async () => {
      useSessionsStore.setState({ sessions: [director('interactive'), manager('d')] })
      await vi.waitFor(() => expect(selectSessionChecklist(useChecklistStore.getState(), 'm1').loaded).toBe(true))
      expect(read()).toBeNull()
    })

    it('refetches_when_it_is_re_parented_out_of_the_tree', async () => {
      own()
      useSessionsStore.setState({ sessions: [director('director'), manager(undefined)] })
      await vi.waitFor(() => expect(read()?.id).toBe('own'))
    })

    it('keeps_the_shared_list_while_the_tree_is_unchanged', () => {
      useSessionsStore.setState({ sessions: [director('director'), manager('d'), { id: 'x' } as never] })
      expect(read()?.id).toBe('tree')
    })

    it('keeps_the_shared_list_while_the_director_is_away', () => {
      get.mockClear()
      useSessionsStore.setState({ sessions: [director('away'), manager('d')] })
      expect(get).not.toHaveBeenCalled()
      expect(read()?.id).toBe('tree')
    })
  })
})
