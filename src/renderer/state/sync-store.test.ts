import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SYNC_INTERVAL_MS, acquireSyncTriggers, useSyncStore } from './sync-store'

const { load, refreshGitStatus, announce, notifyPersistentError, sessions } = vi.hoisted(() => ({
  load: vi.fn(),
  refreshGitStatus: vi.fn(),
  announce: vi.fn(),
  notifyPersistentError: vi.fn(),
  sessions: [] as { id: string; status: string; stopReason?: string }[]
}))

vi.mock('./git-changes-store', () => ({ useGitChangesStore: { getState: () => ({ load }) } }))
vi.mock('./file-explorer-store', () => ({ useFileExplorerStore: { getState: () => ({ refreshGitStatus }) } }))
vi.mock('./sessions-store', () => ({ useSessionsStore: { getState: () => ({ sessions, open: vi.fn() }) } }))
vi.mock('./notify', () => ({ notify: vi.fn(), notifyPersistentError }))
vi.mock('../features/chat/chatAreaAnnouncer', () => ({ useChatAreaAnnouncer: { getState: () => ({ announce }) } }))

const syncStatus = vi.fn()
const pullDefault = vi.fn()
const send = vi.fn()
const doc = { visibilityState: 'visible' }
const focusListeners = new Set<() => void>()
const status = { behind: 2, defaultBranch: 'main', onDefault: false, blockedReason: null }

beforeEach(() => {
  vi.useFakeTimers()
  useSyncStore.setState({ bySession: {} })
  for (const mock of [load, refreshGitStatus, announce, notifyPersistentError, syncStatus, pullDefault, send]) mock.mockReset()
  syncStatus.mockResolvedValue({ ok: true, value: status })
  send.mockResolvedValue({ ok: true, value: undefined })
  focusListeners.clear()
  Object.assign(globalThis, {
    document: doc,
    window: {
      refract: { sessions: { syncStatus, pullDefault }, chat: { send } },
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
      addEventListener: (_: string, listener: () => void) => focusListeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => focusListeners.delete(listener)
    }
  })
})

afterEach(() => vi.useRealTimers())

describe('useSyncStore.refresh', () => {
  it('Given two refreshes at once, When the fetch is in flight, Then they share one syncStatus call', async () => {
    await Promise.all([useSyncStore.getState().refresh('s-share'), useSyncStore.getState().refresh('s-share')])
    expect(syncStatus).toHaveBeenCalledTimes(1)
    expect(useSyncStore.getState().bySession['s-share']?.behind).toBe(2)
  })

  it('Given a later count fails, When refreshed, Then the last good figure stays', async () => {
    await useSyncStore.getState().refresh('s-keep')
    syncStatus.mockResolvedValue({ ok: true, value: { ...status, behind: null } })
    await useSyncStore.getState().refresh('s-keep')
    expect(useSyncStore.getState().bySession['s-keep']?.behind).toBe(2)
  })

  it('Given the IPC rejects, When refreshed, Then nothing throws and nothing changes', async () => {
    syncStatus.mockRejectedValue(new Error('boom'))
    await expect(useSyncStore.getState().refresh('s-reject')).resolves.toBeUndefined()
    expect(useSyncStore.getState().bySession['s-reject']).toBeUndefined()
  })
})

describe('useSyncStore.pull', () => {
  it('Given a merge, When pulled, Then the git-changes and Explorer stores refresh and the start and the result are announced', async () => {
    pullDefault.mockResolvedValue({ ok: true, value: { status: 'merged', mode: 'merge', commits: 2, defaultBranch: 'main' } })
    await useSyncStore.getState().pull('s-merge')
    expect(load).toHaveBeenCalledExactlyOnceWith('s-merge')
    expect(refreshGitStatus).toHaveBeenCalledExactlyOnceWith('s-merge')
    expect(announce.mock.calls.map((call) => call[0])).toEqual(['Pulling the default branch\'s remote…', 'Merged 2 commits from origin/main'])
    expect(useSyncStore.getState().bySession['s-merge']).toMatchObject({ behind: 0, pulling: false })
  })

  it('Given a second press while pulling, When pulled, Then pullDefault runs once', async () => {
    let release: (value: unknown) => void = () => {}
    // The web tsconfig lib predates `Promise.withResolvers`, so the executor form is the only one that compiles.
    pullDefault.mockReturnValue(new Promise((resolve) => (release = resolve)))
    const first = useSyncStore.getState().pull('s-twice')
    const second = await useSyncStore.getState().pull('s-twice')
    expect(second.status).toBe('error')
    release({ ok: true, value: { status: 'up-to-date', defaultBranch: 'main' } })
    await first
    expect(pullDefault).toHaveBeenCalledTimes(1)
  })

  it('Given a conflict, When pulled, Then a persistent notice names the files and the stores are not refreshed', async () => {
    pullDefault.mockResolvedValue({ ok: true, value: { status: 'conflict', files: ['a.ts'], defaultBranch: 'main' } })
    await useSyncStore.getState().pull('s-conflict')
    expect(notifyPersistentError).toHaveBeenCalledTimes(1)
    expect(notifyPersistentError).toHaveBeenCalledWith(
      expect.stringContaining('a.ts'),
      expect.objectContaining({ action: expect.objectContaining({ label: 'Ask the agent to merge' }) })
    )
    expect(load).not.toHaveBeenCalled()
  })

  it('Given the IPC fails, When pulled, Then the error is stored and surfaced', async () => {
    pullDefault.mockResolvedValue({ ok: false, error: { code: 'git-failed', message: 'no network' } })
    await useSyncStore.getState().pull('s-fail')
    expect(useSyncStore.getState().bySession['s-fail']).toMatchObject({ pulling: false, error: 'no network' })
    expect(notifyPersistentError).toHaveBeenCalledWith('Pull failed. no network', expect.anything())
  })
})

describe('useSyncStore.askAgentToMerge', () => {
  it('Given a conflict, When asked, Then the agent gets a merge prompt and the conflict clears', async () => {
    pullDefault.mockResolvedValue({ ok: true, value: { status: 'conflict', files: ['a.ts'], defaultBranch: 'main' } })
    await useSyncStore.getState().pull('s-ask')
    expect(await useSyncStore.getState().askAgentToMerge('s-ask')).toBe(true)
    expect(send).toHaveBeenCalledWith('s-ask', expect.stringContaining('Merge origin/main into this branch'))
    expect(useSyncStore.getState().bySession['s-ask']?.conflict).toBeNull()
  })

  it('Given no conflict, When asked, Then nothing is sent', async () => {
    expect(await useSyncStore.getState().askAgentToMerge('s-none')).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })
})

describe('acquireSyncTriggers', () => {
  it('Given a shown button, When acquired, Then it counts now, on window focus and every 5 minutes while visible', async () => {
    const release = acquireSyncTriggers('s-trig')
    expect(syncStatus).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(0)
    for (const listener of focusListeners) listener()
    await vi.advanceTimersByTimeAsync(0)
    expect(syncStatus).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS)
    expect(syncStatus).toHaveBeenCalledTimes(3)
    release()
  })

  it('Given a hidden window, When the timer fires, Then it does not count', async () => {
    const release = acquireSyncTriggers('s-hidden')
    await vi.advanceTimersByTimeAsync(0)
    doc.visibilityState = 'hidden'
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS)
    expect(syncStatus).toHaveBeenCalledTimes(1)
    release()
  })

  it('Given the last holder leaves, When released, Then the timer and focus listener stop', async () => {
    const releaseA = acquireSyncTriggers('s-rel')
    const releaseB = acquireSyncTriggers('s-rel')
    await vi.advanceTimersByTimeAsync(0)
    releaseA()
    expect(focusListeners.size).toBe(1)
    releaseB()
    expect(focusListeners.size).toBe(0)
    syncStatus.mockClear()
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 2)
    expect(syncStatus).not.toHaveBeenCalled()
  })
})
