import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TranscriptItem } from '../../../shared/model'
import { announceFirstMessage, subscribeConversationsChanged } from './conversationChanges'

const user: TranscriptItem = { kind: 'user', id: 'u1', text: 'hello', at: 0 }
const assistant = { kind: 'assistant', id: 'a1', text: 'hi', at: 0 } as unknown as TranscriptItem

describe('announceFirstMessage', () => {
  let unsubscribe: (() => void) | null = null
  afterEach(() => unsubscribe?.())

  function listen() {
    const heard = vi.fn()
    unsubscribe = subscribeConversationsChanged(heard)
    return heard
  }

  it('Given a Conversation with no user message yet, When one is sent, Then the Session list is told it changed', () => {
    const heard = listen()
    announceFirstMessage('s1', [])
    expect(heard).toHaveBeenCalledWith('s1')
  })

  it('Given a Conversation with only agent output, When a message is sent, Then it still counts as the first message', () => {
    const heard = listen()
    announceFirstMessage('s1', [assistant])
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('Given a Conversation that already has a user message, When another is sent, Then nothing is announced (no read per message)', () => {
    const heard = listen()
    announceFirstMessage('s1', [user, assistant])
    expect(heard).not.toHaveBeenCalled()
  })
})
