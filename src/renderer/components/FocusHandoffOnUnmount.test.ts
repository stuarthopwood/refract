import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The repo has no jsdom, so the hooks are swapped for recorders: the layout effect's cleanup is what runs on unmount.
const hooks = vi.hoisted(() => ({ refs: [] as { current: unknown }[], cleanups: [] as (() => void)[] }))
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useRef: (initial: unknown) => {
      const ref = { current: initial }
      hooks.refs.push(ref)
      return ref
    },
    useLayoutEffect: (effect: () => () => void) => {
      hooks.cleanups.push(effect())
    }
  }
})

import { FocusHandoffOnUnmount } from './FocusHandoffOnUnmount'

const inside = { id: 'inside' }
const outside = { id: 'outside' }

/** Renders once, points the wrapper ref at a stand-in node that contains only `inside`, and returns the unmount cleanup. */
function mountWith(onFocusLost: () => void): () => void {
  FocusHandoffOnUnmount({ onFocusLost, children: null })
  const [wrapperRef] = hooks.refs
  if (wrapperRef) wrapperRef.current = { contains: (node: unknown) => node === inside }
  const cleanup = hooks.cleanups[0]
  if (!cleanup) throw new Error('no layout effect registered')
  return cleanup
}

describe('FocusHandoffOnUnmount', () => {
  beforeEach(() => {
    hooks.refs.length = 0
    hooks.cleanups.length = 0
  })
  afterAll(() => vi.unstubAllGlobals())

  it('reports the loss when it unmounts while focus is inside', () => {
    vi.stubGlobal('document', { activeElement: inside })
    const onFocusLost = vi.fn()
    mountWith(onFocusLost)()
    expect(onFocusLost).toHaveBeenCalledOnce()
  })

  it('stays quiet when it unmounts while focus is elsewhere', () => {
    vi.stubGlobal('document', { activeElement: outside })
    const onFocusLost = vi.fn()
    mountWith(onFocusLost)()
    expect(onFocusLost).not.toHaveBeenCalled()
  })
})
