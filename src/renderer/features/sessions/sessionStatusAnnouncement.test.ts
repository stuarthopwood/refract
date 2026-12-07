import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionStatus } from '../../../shared/model'
import { useSessionsStore } from '@/state/sessions-store'
import { sessionStatusAnnouncement, statusSnapshot, watchSessionStatuses } from './sessionStatusAnnouncement'

interface StatusRow {
  id: string
  name: string
  status: SessionStatus
}
const row = (id: string, status: SessionStatus): StatusRow => ({ id, name: `Session ${id}`, status })
const before = (...entries: [string, SessionStatus][]) => new Map(entries)
const shown = { visibleIds: ['front'], chatHidden: false }

describe('sessionStatusAnnouncement (#71)', () => {
  it('announces a background Session that needs the developer', () => {
    expect(sessionStatusAnnouncement(before(['a', 'working']), [row('a', 'needs-you')], shown)).toBe('Session a needs you')
  })

  it('announces a background Session that finished a turn', () => {
    expect(sessionStatusAnnouncement(before(['a', 'working']), [row('a', 'idle')], shown)).toBe('Session a finished')
  })

  it('announces a background Session that stopped', () => {
    expect(sessionStatusAnnouncement(before(['a', 'working']), [row('a', 'stopped')], shown)).toBe('Session a stopped')
  })

  it('stays silent for the Session in view', () => {
    expect(sessionStatusAnnouncement(before(['front', 'working']), [row('front', 'needs-you')], shown)).toBeNull()
  })

  it('leaves "needs you" to the chat toggle while the chat pane is hidden', () => {
    expect(sessionStatusAnnouncement(before(['a', 'working']), [row('a', 'needs-you')], { visibleIds: [], chatHidden: true })).toBeNull()
  })

  it('stays silent for a new Session, an unchanged status, and idle that was not a finished turn', () => {
    expect(sessionStatusAnnouncement(before(), [row('a', 'needs-you')], shown)).toBeNull()
    expect(sessionStatusAnnouncement(before(['a', 'idle']), [row('a', 'idle')], shown)).toBeNull()
    expect(sessionStatusAnnouncement(before(['a', 'needs-you']), [row('a', 'idle')], shown)).toBeNull()
  })

  it('joins several changes into one message', () => {
    expect(sessionStatusAnnouncement(before(['a', 'working'], ['b', 'working']), [row('a', 'idle'), row('b', 'stopped')], shown)).toBe(
      'Session a finished. Session b stopped'
    )
  })
  it('cuts a long name and flattens a newline inside it', () => {
    const long = 'n'.repeat(200)
    const message = sessionStatusAnnouncement(before(['a', 'working']), [{ id: 'a', name: `${long}\nnext`, status: 'stopped' }], shown)
    expect(message).toBe(`${'n'.repeat(79)}… stopped`)
  })

  it('announces stopped and finished while the chat pane is hidden, but not needs-you', () => {
    const hidden = { visibleIds: [], chatHidden: true }
    expect(sessionStatusAnnouncement(before(['a', 'working'], ['b', 'working'], ['c', 'working']), [row('a', 'stopped'), row('b', 'idle'), row('c', 'needs-you')], hidden)).toBe(
      'Session a stopped. Session b finished'
    )
  })
})

type StoreRows = Parameters<typeof useSessionsStore.setState>[0]
const setSessions = (...rows: StatusRow[]) => useSessionsStore.setState({ sessions: rows } as unknown as StoreRows)

describe('watchSessionStatuses (#71)', () => {
  const announce = vi.fn()
  let stop: (() => void) | undefined
  const watch = (previous: { current: Map<string, SessionStatus> }, options = shown) => (stop = watchSessionStatuses(previous, options, announce))

  beforeEach(() => {
    announce.mockClear()
    setSessions()
  })
  afterEach(() => stop?.())

  it('takes the baseline from the store at mount, so a Session already waiting is silent', () => {
    // Mutation: start from an empty map and announce every existing Session.
    setSessions(row('a', 'needs-you'))
    watch({ current: statusSnapshot(useSessionsStore.getState().sessions) })
    expect(announce).not.toHaveBeenCalled()
  })

  it('announces a later transition of a background Session', () => {
    setSessions(row('a', 'working'))
    watch({ current: statusSnapshot(useSessionsStore.getState().sessions) })
    setSessions(row('a', 'stopped'))
    expect(announce).toHaveBeenCalledExactlyOnceWith('Session a stopped')
  })

  it('catches a transition that landed while the pane switch had no subscription', () => {
    // Mutation: rebuild `previous` from the store on every subscribe, which absorbs this transition silently.
    setSessions(row('a', 'working'))
    const previous = { current: statusSnapshot(useSessionsStore.getState().sessions) }
    watch(previous)()
    setSessions(row('a', 'stopped'))
    expect(announce).not.toHaveBeenCalled()
    watch(previous)
    expect(announce).toHaveBeenCalledExactlyOnceWith('Session a stopped')
  })

  it('stops announcing once unsubscribed', () => {
    setSessions(row('a', 'working'))
    watch({ current: statusSnapshot(useSessionsStore.getState().sessions) })()
    setSessions(row('a', 'stopped'))
    expect(announce).not.toHaveBeenCalled()
  })

  it('treats a removed Session as gone: no message, and a new Session reusing its id is silent', () => {
    setSessions(row('a', 'working'))
    const previous = { current: statusSnapshot(useSessionsStore.getState().sessions) }
    watch(previous)
    setSessions()
    expect(announce).not.toHaveBeenCalled()
    expect(previous.current.has('a')).toBe(false)
    setSessions(row('a', 'stopped'))
    expect(announce).not.toHaveBeenCalled()
  })

  it('stays silent for the visible Session and for a store update that changes no status', () => {
    setSessions(row('front', 'working'))
    watch({ current: statusSnapshot(useSessionsStore.getState().sessions) })
    setSessions(row('front', 'stopped'))
    setSessions(row('front', 'stopped'))
    expect(announce).not.toHaveBeenCalled()
  })
})
