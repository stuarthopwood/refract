// #453: after a palette action collapses the Session list, focus must not be restored onto an invoker inside the now-inert list.
import { describe, expect, it, vi, type Mock } from 'vitest'
import { canRefocusInvoker, recoverStrandedFocus } from './paletteFocusRestore'

const body = { isConnected: true } as unknown as Element

function element(options: { connected?: boolean; inert?: boolean } = {}): HTMLElement & { focus: Mock } {
  return {
    isConnected: options.connected ?? true,
    closest: (selector: string) => (selector === '[inert]' && options.inert ? {} : null),
    focus: vi.fn()
  } as unknown as HTMLElement & { focus: Mock }
}

describe('canRefocusInvoker', () => {
  it.each([
    ['null', null, false],
    ['a connected invoker', element(), true],
    ['a disconnected invoker', element({ connected: false }), false],
    ['an invoker inside an inert area, such as the collapsed Session list', element({ inert: true }), false]
  ])('%s -> %s', (_name, invoker, expected) => {
    expect(canRefocusInvoker(invoker)).toBe(expected)
  })
})

describe('recoverStrandedFocus', () => {
  it('leaves focus alone when the action already moved it somewhere real', () => {
    const invoker = element()
    const fallback = vi.fn()
    recoverStrandedFocus({ active: element(), body, invoker, fallback })
    expect(invoker.focus).not.toHaveBeenCalled()
    expect(fallback).not.toHaveBeenCalled()
  })

  it('returns stranded focus to the invoker', () => {
    const invoker = element()
    const fallback = vi.fn()
    recoverStrandedFocus({ active: body, body, invoker, fallback })
    expect(invoker.focus).toHaveBeenCalledOnce()
    expect(fallback).not.toHaveBeenCalled()
  })

  it('uses the fallback, never the invoker, when the invoker sits in the Session list the action just collapsed', () => {
    const invoker = element({ inert: true })
    const fallback = vi.fn()
    recoverStrandedFocus({ active: body, body, invoker, fallback })
    expect(invoker.focus).not.toHaveBeenCalled()
    expect(fallback).toHaveBeenCalledOnce()
  })

  it('treats a null or detached active element as stranded', () => {
    const fallback = vi.fn()
    recoverStrandedFocus({ active: null, body, invoker: null, fallback })
    recoverStrandedFocus({ active: element({ connected: false }), body, invoker: element({ connected: false }), fallback })
    expect(fallback).toHaveBeenCalledTimes(2)
  })
})
