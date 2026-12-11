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

describe('token-guard-calls-store, event token-guard:auto-handoff', () => {
  beforeEach(() => useTokenGuardCallsStore.setState({ bySession: {}, handingOff: {}, handoffError: {}, handoffNotice: {}, autoHandoffStoodDown: {} }))
  afterEach(() => vi.unstubAllGlobals())

  it('started marks the Session as handing off with the polite status, and clears an old error', () => {
    useTokenGuardCallsStore.setState({ handoffError: { s1: 'earlier failure' } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('started', { forced: true }))
    expect(s1()).toEqual({ handingOff: true, error: null, notice: 'Handing off…' })
  })

  it('notified sets the polite status and leaves the busy flag and any error alone', () => {
    useTokenGuardCallsStore.setState({ handoffError: { s1: 'earlier failure' } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('notified'))
    const { handingOff, error, notice } = s1()
    expect(notice).toBe('Refract asked the agent to hand off')
    expect(handingOff).toBeFalsy()
    expect(error).toBe('earlier failure')
  })

  it('done ends the busy state and reports the new Conversation without an error', () => {
    useTokenGuardCallsStore.setState({ handingOff: { s1: true } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('done'))
    expect(s1()).toEqual({ handingOff: false, error: null, notice: 'Handed off to a new Conversation' })
  })

  it('failed ends the busy state and keeps the reason as the error the banner shows', () => {
    useTokenGuardCallsStore.setState({ handingOff: { s1: true }, handoffNotice: { s1: 'Handing off…' } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('failed', { reason: 'The summary turn failed.' }))
    expect(s1()).toEqual({ handingOff: false, error: 'The summary turn failed.', notice: '' })
  })

  it('failed without a reason still sets an error that says the Conversation is still usable', () => {
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('failed'))
    expect(s1().error).toBe('The handoff did not finish. You can keep working in this Conversation.')
  })

  it('failed stands automatic handoff down for the Conversation until a new one arrives', () => {
    const store = useTokenGuardCallsStore.getState()
    store.setCalls({ sessionId: 's1', conversationId: 'c1', calls: 500 })
    expect(useTokenGuardCallsStore.getState().autoHandoffStoodDown['s1']).toBeFalsy()
    store.applyAutoHandoff(event('failed', { reason: 'x' }))
    store.setCalls({ sessionId: 's1', conversationId: 'c1', calls: 501 })
    expect(useTokenGuardCallsStore.getState().autoHandoffStoodDown['s1']).toBe(true)
    store.setCalls({ sessionId: 's1', conversationId: 'c2', calls: 1 })
    expect(useTokenGuardCallsStore.getState().autoHandoffStoodDown['s1']).toBe(false)
  })

  it('done does not stand automatic handoff down', () => {
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('done'))
    expect(useTokenGuardCallsStore.getState().autoHandoffStoodDown['s1']).toBeFalsy()
  })

  it('touches only the Session the event names', () => {
    useTokenGuardCallsStore.setState({ handingOff: { s2: false }, handoffError: { s2: null }, handoffNotice: { s2: '' } })
    useTokenGuardCallsStore.getState().applyAutoHandoff(event('failed', { reason: 'x' }))
    const state = useTokenGuardCallsStore.getState()
    expect([state.handingOff['s2'], state.handoffError['s2'], state.handoffNotice['s2']]).toEqual([false, null, ''])
  })

  it('makes the manual Hand off a no-op while an automatic one is in progress', async () => {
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
    expect(s1().notice).toBe('Handed off to a new Conversation')
  })
})
