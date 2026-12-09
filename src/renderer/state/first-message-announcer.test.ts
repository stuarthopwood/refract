import { describe, expect, it, vi } from 'vitest'
import type { TranscriptOp } from '../../shared/ipc'
import type { TranscriptItem } from '../../shared/model'
import { createFirstMessageAnnouncer } from './first-message-announcer'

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
