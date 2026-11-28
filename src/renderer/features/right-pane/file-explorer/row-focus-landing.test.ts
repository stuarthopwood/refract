import { describe, expect, it } from 'vitest'
import { createFocusLanding, FOCUS_LANDING_MAX_FRAMES } from './row-focus-landing'

interface FakeRow {
  path: string
}

function harness() {
  const mounted = new Map<string, FakeRow>()
  let focused: FakeRow | null = null
  let elsewhere = false
  let queue: Array<() => void> = []
  const focusCalls: string[] = []
  const landing = createFocusLanding<FakeRow>({
    findRow: (path) => mounted.get(path) ?? null,
    isFocused: (row) => focused === row,
    focus: (row) => {
      focused = row
      focusCalls.push(row.path)
    },
    isFocusElsewhere: () => elsewhere,
    schedule: (run) => {
      queue.push(run)
      return () => {
        queue = queue.filter((entry) => entry !== run)
      }
    }
  })
  return {
    landing,
    focusCalls,
    mount: (path: string) => mounted.set(path, { path }),
    // Virtuoso unmounting a row also drops focus to `<body>` when that row held it.
    unmount: (path: string) => {
      if (focused === mounted.get(path)) focused = null
      mounted.delete(path)
    },
    focusedPath: () => focused?.path ?? null,
    setElsewhere: (value: boolean) => {
      elsewhere = value
    },
    frame: () => {
      const run = queue.shift()
      run?.()
    },
    pendingFrames: () => queue.length
  }
}

describe('createFocusLanding', () => {
  it('lands focus on a row that mounts only after the scroll already reported done, with no further range change', () => {
    const h = harness()
    const settle = h.landing.request('README.md')
    settle()
    expect(h.focusedPath()).toBeNull()
    h.frame()
    h.mount('README.md')
    h.frame()
    expect(h.focusedPath()).toBe('README.md')
    expect(h.pendingFrames()).toBe(0)
  })

  it('lands focus when the scroll never reports done at all', () => {
    const h = harness()
    h.landing.request('README.md')
    h.mount('README.md')
    h.frame()
    expect(h.focusedPath()).toBe('README.md')
    expect(h.pendingFrames()).toBe(1)
  })

  it('stops polling after the frame cap when the row never mounts', () => {
    const h = harness()
    h.landing.request('missing.txt')
    for (let i = 0; i < FOCUS_LANDING_MAX_FRAMES + 5; i += 1) h.frame()
    expect(h.pendingFrames()).toBe(0)
    expect(h.focusedPath()).toBeNull()
  })

  it('lets a newer End-then-Home request win and ignores the older request settling late', () => {
    const h = harness()
    h.mount('end.txt')
    h.mount('home.txt')
    const settleEnd = h.landing.request('end.txt')
    const settleHome = h.landing.request('home.txt')
    settleEnd()
    h.frame()
    settleHome()
    expect(h.focusedPath()).toBe('home.txt')
    expect(h.focusCalls).not.toContain('end.txt')
    expect(h.pendingFrames()).toBe(0)
  })

  it('re-claims focus when the landed row is unmounted by a further scroll step before the scroll settles', () => {
    const h = harness()
    const settle = h.landing.request('README.md')
    h.mount('README.md')
    h.frame()
    h.unmount('README.md')
    h.frame()
    h.mount('README.md')
    h.frame()
    expect(h.focusedPath()).toBe('README.md')
    settle()
    expect(h.pendingFrames()).toBe(0)
  })

  it('does not pull focus back after the user moved it outside the tree', () => {
    const h = harness()
    h.landing.request('README.md')
    h.setElsewhere(true)
    h.mount('README.md')
    h.frame()
    expect(h.focusedPath()).toBeNull()
    expect(h.pendingFrames()).toBe(0)
  })

  it('cancel stops a pending landing', () => {
    const h = harness()
    const settle = h.landing.request('README.md')
    h.landing.cancel()
    h.mount('README.md')
    settle()
    expect(h.focusedPath()).toBeNull()
    expect(h.pendingFrames()).toBe(0)
  })
})
