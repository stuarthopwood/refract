import { describe, expect, it, vi } from 'vitest'
import type { TranscriptOp } from '../../shared/ipc'
import type { TranscriptItem } from '../../shared/model'
import { createFirstMessageAnnouncer, isUnstartedSession } from './first-message-announcer'

const user = (id: string): TranscriptItem => ({ kind: 'user', id, text: 'hello', at: 0 })
const agent = { kind: 'assistant', id: 'a1', text: 'hi', at: 0 } as unknown as TranscriptItem
const upsert = (item: TranscriptItem): TranscriptOp => ({ op: 'upsert', item })
const reset = (...items: TranscriptItem[]): TranscriptOp => ({ op: 'reset', items })

function setup() {
  const announce = vi.fn()
  return { announce, announcer: createFirstMessageAnnouncer(announce) }
}

describe('createFirstMessageAnnouncer', () => {
  it('Given a first message sent from the composer or over IPC, When its patch lands, Then nothing is announced until the Session settles, and then once', () => {
    const { announce, announcer } = setup()
    announcer.onStatus('s1', 'working')
    announcer.onPatch('s1', false, [upsert(user('u1'))])
    announcer.onPatch('s1', true, [upsert(agent)])
    announcer.onStatus('s1', 'working')
    expect(announce).not.toHaveBeenCalled()
    announcer.onStatus('s1', 'idle')
    announcer.onStatus('s1', 'idle')
    expect(announce.mock.calls).toEqual([['s1']])
  })

  it('Given `/new <prompt>` resets the transcript and adds the prompt in one patch, When the Session settles, Then it announces once', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', true, [reset(), upsert(user('u1'))])
    announcer.onStatus('s1', 'idle')
    expect(announce).toHaveBeenCalledTimes(1)
  })

  it('Given a Conversation that already has a user message, When later messages are sent, Then nothing is announced', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', true, [upsert(user('u2'))])
    announcer.onStatus('s1', 'idle')
    expect(announce).not.toHaveBeenCalled()
  })

  it('Given a switch to a Conversation with history, When a message follows, Then nothing is announced; a switch to an empty one starts over', () => {
    const { announce, announcer } = setup()
    announcer.onSnapshot('s1', [user('u1'), agent])
    announcer.onPatch('s1', true, [upsert(user('u2'))])
    announcer.onStatus('s1', 'idle')
    expect(announce).not.toHaveBeenCalled()
    announcer.onPatch('s1', true, [reset()])
    announcer.onPatch('s1', false, [upsert(user('u3'))])
    announcer.onStatus('s1', 'idle')
    expect(announce).toHaveBeenCalledTimes(1)
  })

  it('Given a switch to an empty Conversation before the armed Session settled, When it settles, Then the old arming does not announce', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', false, [upsert(user('u1'))])
    announcer.onSnapshot('s1', [])
    announcer.onStatus('s1', 'idle')
    expect(announce).not.toHaveBeenCalled()
  })

  it('Given `/new` resets the transcript over a patch before the armed Session settled, When it settles, Then the old arming does not announce', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', false, [upsert(user('u1'))])
    announcer.onPatch('s1', true, [reset()])
    announcer.onStatus('s1', 'idle')
    expect(announce).not.toHaveBeenCalled()
  })

  it('Given a snapshot that already holds the first message arrives mid-turn, When the Session settles, Then it still announces', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', false, [upsert(user('u1'))])
    announcer.onSnapshot('s1', [user('u1')])
    announcer.onStatus('s1', 'idle')
    expect(announce).toHaveBeenCalledTimes(1)
  })

  it('Given two Sessions, When one settles, Then only its own first message is announced', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', false, [upsert(user('u1'))])
    announcer.onPatch('s2', false, [upsert(user('u2'))])
    announcer.onStatus('s2', 'stopped')
    expect(announce.mock.calls).toEqual([['s2']])
  })
})

describe('a first message that arrives as a reset carrying the user message', () => {
  it('Given a new Conversation was emptied first, When its first message arrives as reset([user]), upsert(user), upsert(assistant), Then the Session settling announces once', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', false, [reset()])
    announcer.onPatch('s1', false, [reset(user('u1')), upsert(user('u1')), upsert(agent)])
    announcer.onStatus('s1', 'idle')
    announcer.onStatus('s1', 'idle')
    expect(announce.mock.calls).toEqual([['s1']])
  })

  it('Given an existing Conversation is opened with reset([user, assistant]) and no empty reset before it, When the Session settles, Then nothing is announced', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', false, [reset(user('u1'), agent)])
    announcer.onStatus('s1', 'idle')
    expect(announce).not.toHaveBeenCalled()
  })

  it('Given a Conversation emptied first, When an existing one is opened over a snapshot and its reset, Then nothing is announced', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', false, [reset()])
    announcer.onSnapshot('s1', [user('u1'), agent])
    announcer.onPatch('s1', false, [reset(user('u1'), agent)])
    announcer.onStatus('s1', 'idle')
    expect(announce).not.toHaveBeenCalled()
  })

  it('Given the transcript already held a user message, When a reset with a user message lands, Then nothing is announced', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', true, [reset(user('u1'), agent)])
    announcer.onStatus('s1', 'idle')
    expect(announce).not.toHaveBeenCalled()
  })

  it('Given a first message armed from a reset, When a reset without a user message lands before it settles, Then it disarms', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', false, [reset()])
    announcer.onPatch('s1', false, [reset(user('u1'))])
    announcer.onPatch('s1', true, [reset()])
    announcer.onStatus('s1', 'idle')
    expect(announce).not.toHaveBeenCalled()
  })
})

describe('a reset that follows the renderer switching Conversations', () => {
  it('Given a new Conversation was emptied, When the user switches to an existing one and its reset lands before the snapshot, Then nothing is announced', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', false, [reset()])
    announcer.onConversationSwitch('s1')
    announcer.onPatch('s1', false, [reset(user('u1'), agent)])
    announcer.onSnapshot('s1', [user('u1'), agent])
    announcer.onStatus('s1', 'idle')
    expect(announce).not.toHaveBeenCalled()
  })

  it('Given a first message is armed, When the user switches Conversations before it settles, Then the switch disarms it', () => {
    const { announce, announcer } = setup()
    announcer.onPatch('s1', false, [reset()])
    announcer.onPatch('s1', false, [upsert(user('u1'))])
    announcer.onConversationSwitch('s1')
    announcer.onStatus('s1', 'idle')
    expect(announce).not.toHaveBeenCalled()
  })
})

describe('a brand-new Session whose first message arrives as reset([user])', () => {
  it('Given the Session was flagged unstarted, When reset([user]) lands and it settles, Then it announces once', () => {
    const { announce, announcer } = setup()
    announcer.onUnstarted('s1')
    announcer.onPatch('s1', false, [reset(user('u1'))])
    announcer.onStatus('s1', 'idle')
    announcer.onStatus('s1', 'idle')
    expect(announce.mock.calls).toEqual([['s1']])
  })

  it('Given an unstarted Session, Then it is the absence of both a transcript and a Conversation that says so', () => {
    expect(isUnstartedSession(false, null)).toBe(true)
    expect(isUnstartedSession(true, null)).toBe(false)
    expect(isUnstartedSession(false, 'conv.jsonl')).toBe(false)
    expect(isUnstartedSession(false, undefined)).toBe(false)
  })
})
