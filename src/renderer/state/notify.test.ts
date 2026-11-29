import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { info, error, dismiss, loading, success, message } = vi.hoisted(() => ({
  info: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
  loading: vi.fn(),
  success: vi.fn(),
  message: vi.fn()
}))
vi.mock('sonner', () => ({ toast: { info, error, dismiss, loading, success, message } }))
import { ASSERTIVE_CLEAR_MS, dismissSlashCommandRefusalToast, notifyComposerRefusal, notifyInfo, notifyPersistentError, notifyProgress } from './notify'

// notify.ts creates its assertive region once and reuses it, so every test shares this one stand-in.
const region = { textContent: '', isConnected: true, setAttribute: vi.fn(), className: '' }

describe('notifyInfo (#2135)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    region.textContent = ''
    vi.stubGlobal('document', { createElement: () => region, body: { appendChild: vi.fn() } })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    info.mockClear()
  })

  // The live region is created on the first announcement and reused, so its attributes are asserted here.
  it('announces the text in an assertive live region', () => {
    notifyInfo('Already closed')
    vi.runOnlyPendingTimers()

    expect(region.setAttribute).toHaveBeenCalledWith('aria-live', 'assertive')
    expect(region.textContent).toBe('Already closed')
  })

  it('shows an info toast on the default duration, with a close button, its text hidden from assistive tech', () => {
    // Mutation: pass the plain string, so sonner's polite region reads the text a second time.
    notifyInfo('Already closed')

    const [title, options] = info.mock.lastCall as [{ props: { 'aria-hidden': boolean; children: string } }, unknown]
    expect(title.props).toEqual({ 'aria-hidden': true, children: 'Already closed' })
    expect(options).toEqual({ id: 'info:Already closed', closeButton: true })
  })

  it('empties the region before filling it, so the same words re-announce', () => {
    // Mutation: fill without emptying first; an identical message is then no DOM change.
    notifyInfo('Already closed')
    vi.runOnlyPendingTimers()
    const seen: string[] = []
    const original = Object.getOwnPropertyDescriptor(region, 'textContent')
    let value = region.textContent
    Object.defineProperty(region, 'textContent', { configurable: true, get: () => value, set: (next: string) => { seen.push(next); value = next } })

    notifyInfo('Already closed')
    vi.runOnlyPendingTimers()

    expect(seen).toEqual(['', 'Already closed'])
    Object.defineProperty(region, 'textContent', original ?? { configurable: true, writable: true, value: '' })
  })

  it('clears the region after the timeout so a stale announcement is not re-read', () => {
    notifyInfo('Already closed')
    vi.advanceTimersToNextTimer()
    expect(region.textContent).toBe('Already closed')

    vi.advanceTimersByTime(ASSERTIVE_CLEAR_MS - 1)
    expect(region.textContent).toBe('Already closed')
    vi.advanceTimersByTime(1)
    expect(region.textContent).toBe('')
  })

  it('lets a newer announcement outlive the older one\'s clear timer', () => {
    // Mutation: leave the first clear timer running, which blanks the second message early.
    notifyInfo('first')
    vi.advanceTimersToNextTimer()
    vi.advanceTimersByTime(ASSERTIVE_CLEAR_MS - 10)
    notifyInfo('second')
    vi.advanceTimersToNextTimer()

    vi.advanceTimersByTime(20)
    expect(region.textContent).toBe('second')
  })
})

describe('notifyProgress.fail (#71)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    region.textContent = ''
    vi.stubGlobal('document', { createElement: () => region, body: { appendChild: vi.fn() } })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    error.mockClear()
    loading.mockClear()
  })

  it('hides the failure text from assistive tech and announces it once, assertively', () => {
    const progress = notifyProgress('op', 'Working')

    progress.fail('Export failed')
    vi.runOnlyPendingTimers()

    const [title, options] = error.mock.lastCall as [{ props: { 'aria-hidden': boolean; children: string } }, { id: string }]
    expect(title.props).toEqual({ 'aria-hidden': true, children: 'Export failed' })
    expect(options.id).toBe('progress-op')
    expect(region.textContent).toBe('Export failed')
  })
})

// Options of the most recent error toast; sonner's `toast.error(text, options)` second argument.
function lastErrorOptions(): { id: string; onDismiss: () => void } {
  return error.mock.lastCall?.[1] as { id: string; onDismiss: () => void }
}

describe('notifyComposerRefusal (#1827)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('document', { createElement: () => ({ setAttribute: vi.fn(), isConnected: true }), body: { appendChild: vi.fn() } })
  })

  afterEach(() => {
    dismissSlashCommandRefusalToast('s1')
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    error.mockClear()
    dismiss.mockClear()
  })

  it('is dismissed by the next successful send in the same Session', () => {
    notifyComposerRefusal("A slash command can't be the first message of /new", 's1')
    const refusalId = lastErrorOptions().id

    dismissSlashCommandRefusalToast('s1')

    expect(dismiss).toHaveBeenCalledWith(refusalId)
  })

  it('survives a send in a different Session', () => {
    notifyComposerRefusal('refused', 's1')

    dismissSlashCommandRefusalToast('s2')

    expect(dismiss).not.toHaveBeenCalled()
  })

  it('replaces the previous refusal rather than stacking', () => {
    notifyComposerRefusal('first', 's1')
    const firstId = lastErrorOptions().id

    notifyComposerRefusal('second', 's1')

    expect(dismiss).toHaveBeenCalledWith(firstId)
  })

  it('is not dismissed twice after the developer closes it', () => {
    notifyComposerRefusal('refused', 's1')
    lastErrorOptions().onDismiss()

    dismissSlashCommandRefusalToast('s1')

    expect(dismiss).not.toHaveBeenCalled()
  })
})

describe('notifyPersistentError (#1921)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    region.textContent = ''
    vi.stubGlobal('document', { createElement: () => region, body: { appendChild: vi.fn() } })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    error.mockClear()
  })

  // The toast's visible title and description are what sonner's polite live region would read a second time.
  function toastNode(argument: unknown): { props: { 'aria-hidden': boolean; children: string } } {
    return argument as { props: { 'aria-hidden': boolean; children: string } }
  }

  it('hides the visible message from assistive technology while keeping the close button', () => {
    notifyPersistentError('Could not save')

    const [title, options] = error.mock.lastCall as [unknown, { closeButton: boolean }]
    expect(toastNode(title).props).toEqual({ 'aria-hidden': true, children: 'Could not save' })
    expect(options.closeButton).toBe(true)
  })

  it('hides the description too and announces both once, assertively', () => {
    notifyPersistentError('Could not save', { description: 'Disk is full' })
    vi.runOnlyPendingTimers()

    const options = error.mock.lastCall?.[1] as { description: unknown }
    expect(toastNode(options.description).props).toEqual({ 'aria-hidden': true, children: 'Disk is full' })
    expect(region.textContent).toBe('Could not save. Disk is full')
  })

  it('keys the toast on the message text so a repeat replaces it', () => {
    notifyPersistentError('Could not save')

    expect(error.mock.lastCall?.[1]).toMatchObject({ id: 'persistent-error:Could not save', duration: Infinity })
  })
})
