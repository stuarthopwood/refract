import { describe, expect, it } from 'vitest'
import { createFocusLanding, FOCUS_LANDING_MAX_FRAMES } from './row-focus-landing'

interface FakeRow {
  path: string
}

function harness() {
  const mounted = new Map<string, FakeRow>()
  let focused: FakeRow | null = null
  // Some element other than a landing target (another row, or something outside the tree).
  let other: object | null = null
  let queue: Array<() => void> = []
  const focusCalls: string[] = []
  const landing = createFocusLanding<FakeRow>({
    findRow: (path) => mounted.get(path) ?? null,
    isFocused: (row) => focused === row,
    focus: (row) => {
      focused = row
      other = null
      focusCalls.push(row.path)
    },
    focusOwner: () => other ?? focused,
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
    // Moves focus to an element that is not a landing target; `null` drops it to `<body>`.
    setOwner: (value: object | null) => {
      other = value
      focused = null
    },
    frame: () => {
      const run = queue.shift()
      run?.()
    },
    frames: (count: number) => {
      for (let i = 0; i < count; i += 1) queue.shift()?.()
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

  it('keeps polling until exactly the frame cap when the row never mounts, then stops', () => {
    const h = harness()
    h.landing.request('missing.txt')
    h.frames(FOCUS_LANDING_MAX_FRAMES - 1)
    expect(h.pendingFrames()).toBe(1)
    h.frame()
    expect(h.pendingFrames()).toBe(0)
    expect(h.focusedPath()).toBeNull()
  })

  it('still lands focus when the scroll reports done only after the pre-settle frame cap was spent', () => {
    const h = harness()
    const settle = h.landing.request('README.md')
    h.frames(FOCUS_LANDING_MAX_FRAMES)
    expect(h.pendingFrames()).toBe(0)
    h.mount('README.md')
    settle()
    expect(h.focusedPath()).toBe('README.md')
    expect(h.pendingFrames()).toBe(0)
  })

  it('gives the post-settle retry its own full frame budget, not what the pre-settle polling left over', () => {
    const h = harness()
    const settle = h.landing.request('README.md')
    h.frames(FOCUS_LANDING_MAX_FRAMES - 20)
    settle()
    h.frames(FOCUS_LANDING_MAX_FRAMES - 40)
    expect(h.pendingFrames()).toBe(1)
    h.mount('README.md')
    h.frame()
    expect(h.focusedPath()).toBe('README.md')
    expect(h.pendingFrames()).toBe(0)
  })

  it('stops the post-settle retry after exactly its own frame cap', () => {
    const h = harness()
    const settle = h.landing.request('missing.txt')
    settle()
    h.frames(FOCUS_LANDING_MAX_FRAMES - 2)
    expect(h.pendingFrames()).toBe(1)
    h.frame()
    expect(h.pendingFrames()).toBe(0)
  })

  it('treats a settle after landing as inert: no refocus and no new frames', () => {
    const h = harness()
    const settle = h.landing.request('README.md')
    h.mount('README.md')
    settle()
    expect(h.focusCalls).toEqual(['README.md'])
    expect(h.pendingFrames()).toBe(0)
    h.unmount('README.md')
    h.mount('README.md')
    settle()
    expect(h.focusCalls).toEqual(['README.md'])
    expect(h.focusedPath()).toBeNull()
    expect(h.pendingFrames()).toBe(0)
  })

  it('treats a settle after the post-settle cap as inert: no refocus and no new frames', () => {
    const h = harness()
    const settle = h.landing.request('README.md')
    settle()
    h.frames(FOCUS_LANDING_MAX_FRAMES)
    expect(h.pendingFrames()).toBe(0)
    h.mount('README.md')
    settle()
    expect(h.focusCalls).toEqual([])
    expect(h.pendingFrames()).toBe(0)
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
    h.setOwner({ outside: true })
    h.mount('README.md')
    h.frame()
    expect(h.focusedPath()).toBeNull()
    expect(h.focusCalls).toEqual([])
    expect(h.pendingFrames()).toBe(0)
  })

  it('does not steal focus from another in-tree row the user moved to after the request began', () => {
    const h = harness()
    h.setOwner({ row: 'origin' })
    h.landing.request('README.md')
    h.setOwner({ row: 'user-picked' })
    h.mount('README.md')
    h.frame()
    expect(h.focusCalls).toEqual([])
    expect(h.pendingFrames()).toBe(0)
  })

  it('claims focus from the element that held it when the request began', () => {
    const h = harness()
    h.setOwner({ row: 'origin' })
    h.landing.request('README.md')
    h.mount('README.md')
    h.frame()
    expect(h.focusedPath()).toBe('README.md')
  })

  it('claims focus from <body> after the origin row was unmounted', () => {
    const h = harness()
    h.setOwner({ row: 'origin' })
    h.landing.request('README.md')
    h.setOwner(null)
    h.mount('README.md')
    h.frame()
    expect(h.focusedPath()).toBe('README.md')
  })

  it('re-claims focus from a stale copy of the target row it focused itself', () => {
    const h = harness()
    h.landing.request('README.md')
    h.mount('README.md')
    h.frame()
    h.mount('README.md')
    h.frame()
    expect(h.focusCalls).toEqual(['README.md', 'README.md'])
    expect(h.pendingFrames()).toBe(1)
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
