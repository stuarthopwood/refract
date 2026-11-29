import { describe, expect, it } from 'vitest'
import { sessionStatusAnnouncement } from './sessionStatusAnnouncement'

const row = (id: string, status: 'idle' | 'working' | 'needs-you' | 'stopped') => ({ id, name: `Session ${id}`, status })
const before = (...entries: [string, 'idle' | 'working' | 'needs-you' | 'stopped'][]) => new Map(entries)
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
})
