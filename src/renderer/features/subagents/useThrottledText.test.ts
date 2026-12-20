// No jsdom and no renderer: `useState`, `useRef` and `useEffect` run against a small slot store (effects with cleanups), so the
// hook's own wiring is exercised as a plain function while fake timers drive the clock.
import type * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const stand = vi.hoisted(() => {
  type Deps = readonly unknown[]
  type EffectCell = { deps?: Deps; cleanup?: void | (() => void) }
  const state = { slots: [] as unknown[], cursor: 0, pending: [] as (() => void)[], dirty: false }
  const slot = <T>(init: () => T): T => {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = init()
    return state.slots[index] as T
  }
  return {
    state,
    useState: <S>(initial: S) => {
      const cell = slot(() => ({ value: initial }))
      return [
        cell.value,
        (next: S | ((prev: S) => S)) => {
          const value = typeof next === 'function' ? (next as (prev: S) => S)(cell.value) : next
          if (Object.is(value, cell.value)) return
          cell.value = value
          state.dirty = true
        }
      ] as const
    },
    useRef: <T>(initial: T) => slot(() => ({ current: initial })),
    useEffect: (effect: () => void | (() => void), deps: Deps) => {
      const cell = slot((): EffectCell => ({}))
      if (cell.deps !== undefined && cell.deps.length === deps.length && cell.deps.every((dep, i) => Object.is(dep, deps[i]))) return
      cell.deps = deps
      state.pending.push(() => {
        if (typeof cell.cleanup === 'function') cell.cleanup()
        cell.cleanup = effect()
      })
    },
    unmount: () => {
      for (const cell of state.slots) {
        const cleanup = (cell as EffectCell | undefined)?.cleanup
        if (typeof cleanup === 'function') cleanup()
      }
    }
  }
})

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: stand.useState,
  useRef: stand.useRef,
  useEffect: stand.useEffect
}))

import { createTextThrottle, THROTTLE_WINDOW_MS, useThrottledText } from './useThrottledText'

beforeEach(() => {
  vi.useFakeTimers()
  stand.state.slots.length = 0
  stand.state.pending.length = 0
})

afterEach(() => {
  vi.useRealTimers()
})

describe('createTextThrottle', () => {
  const setup = (windowMs?: number) => {
    const shown: string[] = []
    return { shown, throttle: createTextThrottle<string>((value) => shown.push(value), windowMs) }
  }

  it('shows the first value at once', () => {
    const { shown, throttle } = setup()
    throttle.push('a')
    expect(shown).toEqual(['a'])
  })

  it('holds faster changes and shows only the latest when the window ends', () => {
    const { shown, throttle } = setup()
    throttle.push('a')
    vi.advanceTimersByTime(100)
    throttle.push('b')
    vi.advanceTimersByTime(300)
    throttle.push('c')
    expect(shown).toEqual(['a'])
    vi.advanceTimersByTime(THROTTLE_WINDOW_MS - 401)
    expect(shown).toEqual(['a'])
    vi.advanceTimersByTime(1)
    expect(shown).toEqual(['a', 'c'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows a value that arrives after the window at once, and starts a new window', () => {
    const { shown, throttle } = setup()
    throttle.push('a')
    vi.advanceTimersByTime(THROTTLE_WINDOW_MS)
    throttle.push('b')
    expect(shown).toEqual(['a', 'b'])
    throttle.push('c')
    expect(shown).toEqual(['a', 'b'])
  })

  it('measures the next window from the trailing show', () => {
    const { shown, throttle } = setup()
    throttle.push('a')
    throttle.push('b')
    vi.advanceTimersByTime(THROTTLE_WINDOW_MS)
    expect(shown).toEqual(['a', 'b'])
    vi.advanceTimersByTime(400)
    throttle.push('c')
    vi.advanceTimersByTime(THROTTLE_WINDOW_MS - 401)
    expect(shown).toEqual(['a', 'b'])
    vi.advanceTimersByTime(1)
    expect(shown).toEqual(['a', 'b', 'c'])
  })

  it('honours a custom window', () => {
    const { shown, throttle } = setup(200)
    throttle.push('a')
    throttle.push('b')
    vi.advanceTimersByTime(200)
    expect(shown).toEqual(['a', 'b'])
  })

  it('reset shows the value at once, drops the pending one and clears the timer', () => {
    const { shown, throttle } = setup()
    throttle.push('a')
    throttle.push('stale')
    throttle.reset('fresh')
    expect(shown).toEqual(['a', 'fresh'])
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(THROTTLE_WINDOW_MS * 2)
    expect(shown).toEqual(['a', 'fresh'])
  })

  it('reset restarts the window', () => {
    const { shown, throttle } = setup()
    throttle.push('a')
    vi.advanceTimersByTime(900)
    throttle.reset('b')
    throttle.push('c')
    vi.advanceTimersByTime(THROTTLE_WINDOW_MS - 1)
    expect(shown).toEqual(['a', 'b'])
    vi.advanceTimersByTime(1)
    expect(shown).toEqual(['a', 'b', 'c'])
  })

  it('is not moved by a wall-clock change, such as a system clock adjustment or sleep', () => {
    const { shown, throttle } = setup()
    throttle.push('a')
    vi.setSystemTime(Date.now() + 3_600_000)
    throttle.push('b')
    expect(shown).toEqual(['a'])
    vi.advanceTimersByTime(THROTTLE_WINDOW_MS)
    expect(shown).toEqual(['a', 'b'])
  })

  it('dispose clears the timer and drops the pending value', () => {
    const { shown, throttle } = setup()
    throttle.push('a')
    throttle.push('b')
    throttle.dispose()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(THROTTLE_WINDOW_MS * 2)
    expect(shown).toEqual(['a'])
  })
})

describe('useThrottledText', () => {
  /** One settled pass: render, run the effects whose dependencies changed, and render again while they dirtied state. */
  function mount(initial: { text: string | null; key: string }) {
    let props = initial
    const view = () => {
      for (let pass = 0; pass < 5; pass++) {
        stand.state.cursor = 0
        stand.state.dirty = false
        const result = useThrottledText(props.text, props.key)
        for (const run of stand.state.pending.splice(0)) run()
        if (!stand.state.dirty) return result
      }
      throw new Error('the hook did not settle')
    }
    view()
    return {
      view,
      rerender(text: string | null, key = props.key) {
        props = { text, key }
        return view()
      }
    }
  }

  it('shows the first text at once', () => {
    expect(mount({ text: 'Starting…', key: 'running' }).view()).toBe('Starting…')
  })

  it('coalesces faster changes to the latest one, shown when a second has passed', () => {
    const row = mount({ text: 'a', key: 'running' })
    expect(row.rerender('b')).toBe('a')
    vi.advanceTimersByTime(300)
    expect(row.rerender('c')).toBe('a')
    vi.advanceTimersByTime(THROTTLE_WINDOW_MS - 301)
    expect(row.view()).toBe('a')
    vi.advanceTimersByTime(1)
    expect(row.view()).toBe('c')
  })

  it('shows a change that comes after a quiet second at once', () => {
    const row = mount({ text: 'a', key: 'running' })
    vi.advanceTimersByTime(THROTTLE_WINDOW_MS)
    expect(row.rerender('b')).toBe('b')
  })

  it('shows the new status text at once and never replays the held running step', () => {
    const row = mount({ text: 'Reading a.ts', key: 'running' })
    row.rerender('Searching the repo')
    expect(vi.getTimerCount()).toBe(1)
    expect(row.rerender('Fixed it', 'finished')).toBe('Fixed it')
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(THROTTLE_WINDOW_MS * 2)
    expect(row.view()).toBe('Fixed it')
  })

  it('clears its timer on unmount', () => {
    const row = mount({ text: 'a', key: 'running' })
    row.rerender('b')
    expect(vi.getTimerCount()).toBe(1)
    stand.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
