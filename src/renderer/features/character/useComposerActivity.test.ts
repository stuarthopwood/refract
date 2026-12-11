import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDraftStore } from '@/state/draft-store'
import { BLUR_IDLE_MS, createComposerActivity, watchComposerActivity } from './useComposerActivity'

const PERSONAL = 'personal-1'
const PROJECT = 'project-1'

type Handler = (event: { target: unknown }) => void

class FakeDocument {
  readonly handlers = new Map<string, Set<Handler>>()
  addEventListener(type: string, handler: Handler): void {
    this.handlers.set(type, (this.handlers.get(type) ?? new Set()).add(handler))
  }
  removeEventListener(type: string, handler: Handler): void {
    this.handlers.get(type)?.delete(handler)
  }
  emit(type: string, target: unknown): void {
    for (const handler of [...(this.handlers.get(type) ?? [])]) handler({ target })
  }
  get listenerCount(): number {
    return [...this.handlers.values()].reduce((sum, set) => sum + set.size, 0)
  }
}

/** A composer textarea inside the pane of `sessionId`, as the real DOM nests them. */
function composerIn(sessionId: string) {
  return { closest: (selector: string) => (selector === '[data-composer-input]' ? { closest: () => ({ getAttribute: () => sessionId }) } : null) }
}

const notAComposer = { closest: () => null }

beforeEach(() => {
  vi.useFakeTimers()
  useDraftStore.setState({ bySession: {} })
})
afterEach(() => vi.useRealTimers())

describe('createComposerActivity', () => {
  it('Given an empty draft, When text appears and grows, Then exactly one true is sent', () => {
    const send = vi.fn()
    const activity = createComposerActivity(send)
    for (let length = 1; length <= 5; length++) activity.setDraftNonEmpty(true)
    expect(send.mock.calls).toEqual([[true]])
  })

  it('Given an active draft, When it is cleared or sent, Then one false is sent and a repeat is silent', () => {
    const send = vi.fn()
    const activity = createComposerActivity(send)
    activity.setDraftNonEmpty(true)
    activity.setDraftNonEmpty(false)
    activity.setDraftNonEmpty(false)
    expect(send.mock.calls).toEqual([[true], [false]])
  })

  it('Given an active draft, When the composer stays blurred for 3 s, Then false is sent once at the deadline', () => {
    const send = vi.fn()
    const activity = createComposerActivity(send)
    activity.setDraftNonEmpty(true)
    activity.composerBlurred()
    vi.advanceTimersByTime(BLUR_IDLE_MS - 1)
    expect(send.mock.calls).toEqual([[true]])
    vi.advanceTimersByTime(1)
    expect(send.mock.calls).toEqual([[true], [false]])
  })

  it('Given a blur, When the composer is refocused before 3 s, Then the timer is cancelled and the character keeps listening', () => {
    const send = vi.fn()
    const activity = createComposerActivity(send)
    activity.setDraftNonEmpty(true)
    activity.composerBlurred()
    vi.advanceTimersByTime(2000)
    activity.composerFocused()
    vi.advanceTimersByTime(10_000)
    expect(send.mock.calls).toEqual([[true]])
  })

  it('Given a pending blur timer, When disposed, Then it never fires', () => {
    const send = vi.fn()
    const activity = createComposerActivity(send)
    activity.setDraftNonEmpty(true)
    activity.composerBlurred()
    activity.dispose()
    vi.advanceTimersByTime(10_000)
    expect(send.mock.calls).toEqual([[true]])
  })

  it('Given a blur with an empty draft, When 3 s pass, Then nothing is sent', () => {
    const send = vi.fn()
    const activity = createComposerActivity(send)
    activity.composerBlurred()
    vi.advanceTimersByTime(10_000)
    expect(send).not.toHaveBeenCalled()
  })

  it('Given a blur then a send inside the 3 s, When the time passes, Then the cancelled timer adds no second false', () => {
    const send = vi.fn()
    const activity = createComposerActivity(send)
    activity.setDraftNonEmpty(true)
    activity.composerBlurred()
    activity.setDraftNonEmpty(false)
    vi.advanceTimersByTime(10_000)
    expect(send.mock.calls).toEqual([[true], [false]])
  })

  it('Given a second blur, When the first timer was pending, Then only the latest deadline counts', () => {
    const send = vi.fn()
    const activity = createComposerActivity(send)
    activity.setDraftNonEmpty(true)
    activity.composerBlurred()
    vi.advanceTimersByTime(2000)
    activity.composerBlurred()
    vi.advanceTimersByTime(2000)
    expect(send.mock.calls).toEqual([[true]])
    vi.advanceTimersByTime(1000)
    expect(send.mock.calls).toEqual([[true], [false]])
  })
})

describe('watchComposerActivity', () => {
  it('Given a Personal Agent Session, When the developer types, Then one call per transition and none per keystroke', () => {
    const send = vi.fn()
    const stop = watchComposerActivity(PERSONAL, send, new FakeDocument() as never)
    const { setText } = useDraftStore.getState()
    setText(PERSONAL, 'h')
    setText(PERSONAL, 'he')
    setText(PERSONAL, 'hel')
    setText(PERSONAL, '')
    expect(send.mock.calls).toEqual([
      [PERSONAL, true],
      [PERSONAL, false]
    ])
    stop()
  })

  it('Given a draft in a Project Session, When it changes, Then the Personal Agent Session hears nothing and no text is sent', () => {
    const send = vi.fn()
    const stop = watchComposerActivity(PERSONAL, send, new FakeDocument() as never)
    useDraftStore.getState().setText(PROJECT, 'secret prompt')
    expect(send).not.toHaveBeenCalled()
    useDraftStore.getState().setText(PERSONAL, 'secret prompt')
    expect(JSON.stringify(send.mock.calls)).not.toContain('secret')
    stop()
  })

  it('Given a draft, When this Session composer blurs for 3 s, Then false is sent; a refocus first cancels it', () => {
    const send = vi.fn()
    const doc = new FakeDocument()
    const stop = watchComposerActivity(PERSONAL, send, doc as never)
    useDraftStore.getState().setText(PERSONAL, 'hi')
    doc.emit('focusout', composerIn(PERSONAL))
    vi.advanceTimersByTime(2000)
    doc.emit('focusin', composerIn(PERSONAL))
    vi.advanceTimersByTime(5000)
    expect(send.mock.calls).toEqual([[PERSONAL, true]])
    doc.emit('focusout', composerIn(PERSONAL))
    vi.advanceTimersByTime(BLUR_IDLE_MS)
    expect(send.mock.calls).toEqual([
      [PERSONAL, true],
      [PERSONAL, false]
    ])
    stop()
  })

  it('Given a draft, When focus leaves another pane\'s composer or a non-composer, Then the blur timer does not start', () => {
    const send = vi.fn()
    const doc = new FakeDocument()
    const stop = watchComposerActivity(PERSONAL, send, doc as never)
    useDraftStore.getState().setText(PERSONAL, 'hi')
    doc.emit('focusout', composerIn(PROJECT))
    doc.emit('focusout', notAComposer)
    doc.emit('focusout', null)
    vi.advanceTimersByTime(10_000)
    expect(send.mock.calls).toEqual([[PERSONAL, true]])
    stop()
  })

  it('Given a pending blur timer, When the watcher stops, Then the timer is cancelled and every listener is removed', () => {
    const send = vi.fn()
    const doc = new FakeDocument()
    const stop = watchComposerActivity(PERSONAL, send, doc as never)
    useDraftStore.getState().setText(PERSONAL, 'hi')
    doc.emit('focusout', composerIn(PERSONAL))
    stop()
    vi.advanceTimersByTime(10_000)
    useDraftStore.getState().setText(PERSONAL, '')
    expect(send.mock.calls).toEqual([[PERSONAL, true], [PERSONAL, false]])
    expect(doc.listenerCount).toBe(0)
  })

  it('Given a draft already typed, When the watcher starts, Then it reports active at once, and false when it stops', () => {
    useDraftStore.getState().setText(PERSONAL, 'already here')
    const send = vi.fn()
    const stop = watchComposerActivity(PERSONAL, send, new FakeDocument() as never)
    expect(send.mock.calls).toEqual([[PERSONAL, true]])
    stop()
    expect(send.mock.calls).toEqual([[PERSONAL, true], [PERSONAL, false]])
  })
})
