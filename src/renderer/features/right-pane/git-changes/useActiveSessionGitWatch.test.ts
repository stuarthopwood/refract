import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ReactModule from 'react'

// The repo has no jsdom, so `useEffect` is swapped for a recorder: running its effect is "mount", the returned cleanup is "unmount".
const hooks = vi.hoisted(() => ({ cleanups: [] as (void | (() => void))[] }))
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactModule>()
  return { ...actual, useEffect: (effect: () => void | (() => void)) => hooks.cleanups.push(effect()) }
})

const watch = vi.hoisted(() => ({ acquire: vi.fn(), release: vi.fn(), restart: vi.fn() }))
vi.mock('@/state/watch-refs', () => ({ gitChangesWatch: watch }))

const load = vi.hoisted(() => vi.fn())
vi.mock('@/state', () => ({ useGitChangesStore: { getState: () => ({ load }) } }))

import { useActiveSessionGitWatch } from './useActiveSessionGitWatch'

/** Renders once and returns the unmount: every effect cleanup the render registered. */
function mount(sessionId: string | null): () => void {
  hooks.cleanups.length = 0
  useActiveSessionGitWatch(sessionId)
  return () => hooks.cleanups.forEach((cleanup) => typeof cleanup === 'function' && cleanup())
}

describe('useActiveSessionGitWatch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('window', { refract: { onFileExplorerReset: () => () => undefined } })
  })

  it('starts the watch and loads the snapshot for the active Session with no panel open', () => {
    mount('s1')
    expect(watch.acquire).toHaveBeenCalledExactlyOnceWith('s1')
    expect(load).toHaveBeenCalledExactlyOnceWith('s1')
  })

  it('releases the watch when the Session switches or the rail unmounts', () => {
    mount('s1')()
    expect(watch.release).toHaveBeenCalledExactlyOnceWith('s1')
  })

  it('does nothing without a Session', () => {
    mount(null)
    expect(watch.acquire).not.toHaveBeenCalled()
    expect(load).not.toHaveBeenCalled()
  })
})
