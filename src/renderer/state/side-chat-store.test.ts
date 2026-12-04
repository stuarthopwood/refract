// #2075 FR-028: the Side chat draft lives in the store so a tab switch (panel unmount) keeps the unsent question.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { withSteerInstruction } from '../../shared/side-chat-inject'
import { useSideChatStore } from './side-chat-store'

beforeEach(() => useSideChatStore.setState({ bySession: {}, draftBySession: {}, steerBySession: {}, injectedBySession: {} }))

describe('useSideChatStore draft', () => {
  it('keeps the unsent question when the thread is cleared on a Conversation change', () => {
    useSideChatStore.getState().setDraft('s1', 'why?')
    useSideChatStore.getState().clearThread('s1')
    expect(useSideChatStore.getState().draftBySession.s1).toBe('why?')
  })

  it('keeps each Session draft apart', () => {
    useSideChatStore.getState().setDraft('s1', 'one')
    useSideChatStore.getState().setDraft('s2', 'two')
    expect(useSideChatStore.getState().draftBySession).toEqual({ s1: 'one', s2: 'two' })
  })

  it('drops the entry when the draft is cleared to empty', () => {
    useSideChatStore.getState().setDraft('s1', 'one')
    useSideChatStore.getState().setDraft('s1', '')
    expect(useSideChatStore.getState().draftBySession).toEqual({})
  })

  it('prunes drafts of Sessions not kept, and returns the same state when nothing goes', () => {
    useSideChatStore.getState().setDraft('keep', 'a')
    useSideChatStore.getState().setDraft('gone', 'b')
    useSideChatStore.getState().pruneDrafts(new Set(['keep']))
    expect(useSideChatStore.getState().draftBySession).toEqual({ keep: 'a' })
    const before = useSideChatStore.getState()
    before.pruneDrafts(new Set(['keep']))
    expect(useSideChatStore.getState()).toBe(before)
  })
})

describe('useSideChatStore steer and inject', () => {
  it('keeps the Steer toggle per Session', () => {
    useSideChatStore.getState().setSteer('s1', true)
    expect(useSideChatStore.getState().steerBySession).toEqual({ s1: true })
    expect(useSideChatStore.getState().steerBySession.s2).toBeUndefined()
  })

  it('records a sent block once', () => {
    useSideChatStore.getState().markInjected('s1', 'r1')
    useSideChatStore.getState().markInjected('s1', 'r1')
    expect(useSideChatStore.getState().injectedBySession.s1).toEqual(['r1'])
  })

  it('asks with the steer instruction only while Steer is on', async () => {
    const ask = vi.fn().mockResolvedValue({ ok: true, value: { record: { id: 'r1', topicId: 'r1', question: 'q', status: 'complete', answer: 'a' } } })
    vi.stubGlobal('window', { refract: { sideChat: { ask } } })
    await useSideChatStore.getState().ask('s1', 'why?')
    expect(ask.mock.calls[0]?.[1]).toBe('why?')
    useSideChatStore.getState().setSteer('s1', true)
    await useSideChatStore.getState().ask('s1', 'why?')
    expect(ask.mock.calls[1]?.[1]).toBe(withSteerInstruction('why?'))
  })
})
