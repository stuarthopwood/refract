import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as NotifyModule from './notify'

// Store modules touch `window`/`document` at import time (`state/index.ts`, `session-list-store.ts`), so they must exist before the imports below run.
vi.hoisted(() => {
  const noop = (): undefined => undefined
  vi.stubGlobal('window', { addEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }) })
  vi.stubGlobal('document', {
    addEventListener: noop,
    hidden: false,
    visibilityState: 'visible',
    documentElement: { dataset: {}, style: { setProperty: noop, removeProperty: noop }, classList: { toggle: noop, add: noop, remove: noop } }
  })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop })
})

// sonner injects a stylesheet through `document` at import time; initStores never renders a toast on this path.
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), success: vi.fn() }) }))

// The real notice appends to `document.body`, which this file's `document` stub does not have.
vi.mock('./notify', async (importOriginal) => ({ ...(await importOriginal<typeof NotifyModule>()), notifyPersistentError: vi.fn() }))

import { useFileExplorerStore } from './file-explorer-store'
import { openGateAfterFirstFrame, resetFirstFrameGateForTests } from './first-frame'
import { useGitChangesStore } from './git-changes-store'
import { initStores } from './init-stores'
import { notifyPersistentError } from './notify'
import { useSessionsStore } from './sessions-store'
import { useTranscriptStore } from './transcript-store'
import { subscribeConversationsChanged } from '../features/chat/conversationChanges'

// The non-visual loads FR-184 defers: GitHub accounts (gates the PR count), update state, holiday overrides.
const DEFERRED_CALLS = ['accounts.github.list', 'updates.getState', 'debug.getOverrides']

let calls: string[] = []
let handlers: Record<string, ((payload: unknown) => void) | undefined> = {}
let frame: (() => void) | null = null

/** Any `window.refract.a.b(...)` records `a.b`, returns a failed Result, and keeps the first argument so a test can fire a subscription's handler. */
function recordingApi(path: string[] = []): unknown {
  return new Proxy(() => undefined, {
    get: (_target, name) => (typeof name === 'string' && name !== 'then' ? recordingApi([...path, name]) : undefined),
    apply: (_target, _this, args: unknown[]) => {
      calls.push(path.join('.'))
      if (typeof args[0] === 'function') handlers[path.join('.')] = args[0] as (payload: unknown) => void
      return Promise.resolve({ ok: false, error: { code: 'test', message: 'recorded' } })
    }
  })
}

beforeEach(() => {
  calls = []
  handlers = {}
  frame = null
  vi.useFakeTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'debug').mockImplementation(() => {})
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    frame = callback
    return 1
  })
  vi.stubGlobal('window', { ...window, refract: recordingApi(), setTimeout: globalThis.setTimeout })
  resetFirstFrameGateForTests()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('initStores startup ordering (FR-184)', () => {
  it('starts_no_non_visual_load_before_the_first_frame_has_painted', async () => {
    initStores()
    openGateAfterFirstFrame()
    frame?.()
    for (const deferred of DEFERRED_CALLS) expect(calls).not.toContain(deferred)
    await vi.advanceTimersByTimeAsync(0)
  })

  it('starts_the_deferred_loads_once_the_first_frame_has_painted', async () => {
    initStores()
    openGateAfterFirstFrame()
    frame?.()
    await vi.advanceTimersByTimeAsync(0)
    for (const deferred of DEFERRED_CALLS) expect(calls).toContain(deferred)
  })

  it('still_runs_the_layout_critical_loads_before_the_first_frame', async () => {
    initStores()
    expect(calls).toContain('settings.get')
    expect(calls).toContain('repositories.list')
    await vi.advanceTimersByTimeAsync(0)
  })

  it('feeds_terminal_tab_state_events_to_the_terminal_store', async () => {
    initStores()
    expect(calls).toContain('terminal.onTabState')
    await vi.advanceTimersByTimeAsync(0)
  })
})

describe('initStores git changes refresh (#464, #1135)', () => {
  it('refetches_the_snapshot_and_the_explorer_decorations_when_the_watcher_pings_a_Session', async () => {
    const load = vi.fn()
    const refreshGitStatus = vi.fn()
    useGitChangesStore.setState({ load })
    useFileExplorerStore.setState({ refreshGitStatus })
    initStores()
    await vi.advanceTimersByTimeAsync(0)
    load.mockClear()
    refreshGitStatus.mockClear()
    handlers['onGitChangesRefresh']?.({ sessionId: 's1' })
    expect(load).toHaveBeenCalledExactlyOnceWith('s1')
    expect(refreshGitStatus).toHaveBeenCalledExactlyOnceWith('s1')
  })
})

describe('initStores prewalk failure notice (#1865)', () => {
  it('shows_OMPs_own_reply_through_the_persistent_notice', async () => {
    initStores()
    await vi.advanceTimersByTimeAsync(0)
    handlers['goal.onPrewalkFailed']?.({ sessionId: 's1', message: 'Model "nope" not found' })
    expect(notifyPersistentError).toHaveBeenCalledExactlyOnceWith('Model "nope" not found')
  })
})

describe('initStores first-message announce (#2483)', () => {
  const userItem = { kind: 'user', id: 'u1', text: 'hi', at: 0 }

  it('tells_the_Session_list_once_when_an_IPC_originated_first_message_lands_and_the_Session_settles', async () => {
    const heard = vi.fn()
    const unsubscribe = subscribeConversationsChanged(heard)
    try {
      useTranscriptStore.getState().reset('s-ipc', [])
      initStores()
      await vi.advanceTimersByTimeAsync(0)
      handlers['onTranscriptPatch']?.({ sessionId: 's-ipc', ops: [{ op: 'upsert', item: userItem }] })
      handlers['onSessionStatus']?.({ sessionId: 's-ipc', status: 'working' })
      expect(heard).not.toHaveBeenCalled()
      handlers['onSessionStatus']?.({ sessionId: 's-ipc', status: 'idle' })
      handlers['onTranscriptPatch']?.({ sessionId: 's-ipc', ops: [{ op: 'upsert', item: { ...userItem, id: 'u2' } }] })
      handlers['onSessionStatus']?.({ sessionId: 's-ipc', status: 'idle' })
      expect(heard.mock.calls).toEqual([['s-ipc']])
    } finally {
      unsubscribe()
    }
  })

  it('tells_the_Session_list_when_a_brand_new_Session_gets_its_first_message_as_a_reset_carrying_it', async () => {
    const heard = vi.fn()
    const unsubscribe = subscribeConversationsChanged(heard)
    try {
      initStores()
      await vi.advanceTimersByTimeAsync(0)
      useSessionsStore.setState({ sessions: [{ id: 's-new', currentConversation: null }] as never })
      handlers['onTranscriptPatch']?.({ sessionId: 's-new', ops: [{ op: 'reset', items: [userItem] }] })
      handlers['onSessionStatus']?.({ sessionId: 's-new', status: 'idle' })
      expect(heard.mock.calls).toEqual([['s-new']])
    } finally {
      unsubscribe()
      useSessionsStore.setState({ sessions: [] })
    }
  })

  it('stays_quiet_when_a_reset_carrying_a_user_message_opens_a_Session_that_already_has_a_Conversation', async () => {
    const heard = vi.fn()
    const unsubscribe = subscribeConversationsChanged(heard)
    try {
      initStores()
      await vi.advanceTimersByTimeAsync(0)
      useSessionsStore.setState({ sessions: [{ id: 's-old', currentConversation: 'old.jsonl' }] as never })
      handlers['onTranscriptPatch']?.({ sessionId: 's-old', ops: [{ op: 'reset', items: [userItem] }] })
      handlers['onSessionStatus']?.({ sessionId: 's-old', status: 'idle' })
      expect(heard).not.toHaveBeenCalled()
    } finally {
      unsubscribe()
      useSessionsStore.setState({ sessions: [] })
    }
  })
})
