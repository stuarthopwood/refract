// FR-712, FR-714, FR-718: a Manager's composer asks a side question through the side chat pipeline and never
// sends, queues or steers the Manager's own turn.
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Store modules touch `window`/`document` at import time, so the stubs must exist before the imports run.
const api = vi.hoisted(() => {
  const noop = (): undefined => undefined
  const refract = { chat: { send: vi.fn(), sendNow: vi.fn(), steer: vi.fn(), queue: vi.fn() }, sideChat: { ask: vi.fn() } }
  vi.stubGlobal('window', { addEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }), refract, setTimeout: () => 0, clearTimeout: noop })
  vi.stubGlobal('document', { addEventListener: noop, hidden: false, visibilityState: 'visible', activeElement: null, body: {}, querySelector: () => null, getElementById: () => null, documentElement: { dataset: {}, style: { setProperty: noop, removeProperty: noop }, classList: { toggle: noop, add: noop, remove: noop } } })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop })
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  vi.stubGlobal('requestAnimationFrame', () => 0)
  return refract
})
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), success: vi.fn() }) }))

import { toast } from 'sonner'
import { useDraftStore, useRightPaneStore, useSideChatStore } from '@/state'
import { askSideQuestion } from './sideQuestion'

const record = { id: 'r1', topicId: 'r1', question: 'why did it pick that?', status: 'complete', answer: 'Because.' }

function seedSideChat(patch: { loaded?: boolean; running?: boolean; loadError?: boolean } = {}): void {
  useSideChatStore.setState({
    bySession: { s1: { records: [], activeTopicRecordId: undefined, running: patch.running ?? false, loaded: patch.loaded ?? true, loadError: patch.loadError ?? false } },
    steerBySession: {}
  })
}

function ask(question: string, status = 'running') {
  const releaseSendGuard = vi.fn()
  const onAsked = vi.fn()
  return { releaseSendGuard, onAsked, done: askSideQuestion({ sessionId: 's1', question, status, releaseSendGuard, onAsked }) }
}

beforeEach(() => {
  vi.clearAllMocks()
  api.sideChat.ask.mockResolvedValue({ ok: true, value: { record } })
  useDraftStore.getState().setText('s1', 'why did it pick that?')
  useRightPaneStore.setState({ openPanelIds: [] })
  seedSideChat()
})

describe('Feature: a Manager side question uses the side chat only', () => {
  it('Scenario: Given a loaded side chat, When a question is asked, Then it goes to sideChat.ask and never to chat.send, sendNow, steer or the queue', async () => {
    const { done } = ask('why did it pick that?')
    await done
    expect(api.sideChat.ask).toHaveBeenCalledWith('s1', 'why did it pick that?', undefined)
    expect(api.chat.send).not.toHaveBeenCalled()
    expect(api.chat.sendNow).not.toHaveBeenCalled()
    expect(api.chat.steer).not.toHaveBeenCalled()
    expect(api.chat.queue).not.toHaveBeenCalled()
  })

  it('Scenario: Given a successful answer, Then the draft is cleared, the send guard is freed and the answer lands in the side chat record list', async () => {
    const { done, releaseSendGuard, onAsked } = ask('why did it pick that?')
    await done
    expect(useDraftStore.getState().bySession.s1?.text ?? '').toBe('')
    expect(releaseSendGuard).toHaveBeenCalledTimes(1)
    expect(onAsked).toHaveBeenCalledTimes(1)
    expect(useSideChatStore.getState().bySession.s1?.records.map((r) => r.id)).toEqual(['r1'])
  })

  it('Scenario: Given the ask fails, Then the draft is kept so the question is not lost', async () => {
    api.sideChat.ask.mockResolvedValue({ ok: false, error: { code: 'x', message: 'btw failed: nope' } })
    const { done, onAsked } = ask('why did it pick that?')
    await done
    expect(useDraftStore.getState().bySession.s1?.text).toBe('why did it pick that?')
    expect(onAsked).not.toHaveBeenCalled()
    expect(api.chat.send).not.toHaveBeenCalled()
  })

  it('Scenario: Given a question already running, Then a second is refused with a toast and nothing is asked', async () => {
    seedSideChat({ running: true })
    const { done } = ask('again?')
    await done
    expect(toast.error).toHaveBeenCalledWith('A side question is already running for this Session.')
    expect(api.sideChat.ask).not.toHaveBeenCalled()
    expect(useDraftStore.getState().bySession.s1?.text).toBe('why did it pick that?')
  })

  it('Scenario: Given the history has not loaded, Then a toast says so, the draft stays and nothing is asked or sent', async () => {
    seedSideChat({ loaded: false })
    const { done } = ask('why?')
    await done
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('still loading'))
    expect(api.sideChat.ask).not.toHaveBeenCalled()
    expect(api.chat.send).not.toHaveBeenCalled()
    expect(useDraftStore.getState().bySession.s1?.text).toBe('why did it pick that?')
  })

  it('Scenario: Given a stopped Manager whose history has not loaded, Then the toast says the Session must be running', async () => {
    seedSideChat({ loaded: false })
    await ask('why?', 'stopped').done
    expect(toast.error).toHaveBeenCalledWith('Side chat is available once the Session is running.')
  })

  it('Scenario: Given a bare /btw, Then the panel opens, the draft clears and nothing is asked', async () => {
    const { done, onAsked } = ask('')
    await done
    expect(useRightPaneStore.getState().openPanelIds).toContain('side-chat')
    expect(api.sideChat.ask).not.toHaveBeenCalled()
    expect(onAsked).toHaveBeenCalledTimes(1)
    expect(useDraftStore.getState().bySession.s1?.text ?? '').toBe('')
  })
})
