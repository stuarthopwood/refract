import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TokenGuardAutoHandoff } from '../../shared/ipc'
import { useTokenGuardCallsStore } from './token-guard-calls-store'

const event = (phase: TokenGuardAutoHandoff['phase'], extra: Partial<TokenGuardAutoHandoff> = {}): TokenGuardAutoHandoff => ({
  sessionId: 's1',
  conversationId: 'c1',
  phase,
  forced: false,
  ...extra
})

const s1 = () => {
  const state = useTokenGuardCallsStore.getState()
  return { handingOff: state.handingOff['s1'], error: state.handoffError['s1'], notice: state.handoffNotice['s1'] }
}

describe('token-guard-calls-store, event token-guard:auto-handoff (#2670, U05, FR-012)', () => {
  beforeEach(() => useTokenGuardCallsStore.setState({ bySession: {}, handingOff: {}, handoffError: {}, handoffNotice: {} }))
  afterEach(() => vi.unstubAllGlobals())

  it('started marks the Session as handing off with the polite status, and clears an old error', () => {
    useTokenGuardCallsStore.setState({ handoffError: { s1: 'earlier failure' } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('started', { forced: true }))
    expect(s1()).toEqual({ handingOff: true, error: null, notice: 'Handing off…' })
  })

  it('notified sets a polite status about the hand off and leaves the busy flag and any error alone', () => {
    useTokenGuardCallsStore.setState({ handoffError: { s1: 'earlier failure' } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('notified'))
    const { handingOff, error, notice } = s1()
    expect(notice).toMatch(/hand ?off/i)
    expect(handingOff).toBeFalsy()
    expect(error).toBe('earlier failure')
  })

  it('done ends the busy state and reports the new Conversation without an error', () => {
    useTokenGuardCallsStore.setState({ handingOff: { s1: true } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('done'))
    expect(s1()).toEqual({ handingOff: false, error: null, notice: 'Handed off to a new conversation' })
  })

  it('failed ends the busy state and keeps the reason as the error the banner shows', () => {
    useTokenGuardCallsStore.setState({ handingOff: { s1: true }, handoffNotice: { s1: 'Handing off…' } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('failed', { reason: 'The summary turn failed.' }))
    expect(s1()).toEqual({ handingOff: false, error: 'The summary turn failed.', notice: '' })
  })

  it('failed without a reason still sets an error, with the manual flow\'s fallback text', () => {
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('failed'))
    expect(s1().error).toBe('Hand off failed.')
  })

  it('touches only the Session the event names', () => {
    useTokenGuardCallsStore.setState({ handingOff: { s2: false }, handoffError: { s2: null }, handoffNotice: { s2: '' } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('failed', { reason: 'x' }))
    const state = useTokenGuardCallsStore.getState()
    expect([state.handingOff['s2'], state.handoffError['s2'], state.handoffNotice['s2']]).toEqual([false, null, ''])
  })

  it('makes the manual Hand off a no-op while an automatic one is in progress (FR-010)', async () => {
    const handoff = vi.fn()
    vi.stubGlobal('window', { refract: { tokenGuard: { handoff } } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('started'))
    expect(await useTokenGuardCallsStore.getState().handOff('s1')).toBe(false)
    expect(handoff).not.toHaveBeenCalled()
  })

  it('lets the developer hand off manually again after a failure', async () => {
    const handoff = vi.fn(async () => ({ ok: true, value: { ok: true } }))
    vi.stubGlobal('window', { refract: { tokenGuard: { handoff } } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('started'))
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('failed', { reason: 'x' }))
    expect(await useTokenGuardCallsStore.getState().handOff('s1')).toBe(true)
    expect(handoff).toHaveBeenCalledExactlyOnceWith('s1')
  })

  it('clears the failure when a new Conversation arrives, but not when the same one gains calls', () => {
    const store = useTokenGuardCallsStore.getState()
    store.setCalls({ sessionId: 's1', conversationId: 'c1', calls: 500 })
    store.applyAutoHandoff(event('failed', { reason: 'The summary turn failed.' }))
    store.setCalls({ sessionId: 's1', conversationId: 'c1', calls: 501 })
    expect(s1().error).toBe('The summary turn failed.')
    store.setCalls({ sessionId: 's1', conversationId: 'c2', calls: 1 })
    expect(s1().error).toBeNull()
  })

  it('keeps the "Handed off" status when the new Conversation\'s first count arrives', () => {
    const store = useTokenGuardCallsStore.getState()
    store.setCalls({ sessionId: 's1', conversationId: 'c1', calls: 500 })
    store.applyAutoHandoff(event('done'))
    store.setCalls({ sessionId: 's1', conversationId: 'c2', calls: 1 })
    expect(s1().notice).toBe('Handed off to a new conversation')
  })
})
