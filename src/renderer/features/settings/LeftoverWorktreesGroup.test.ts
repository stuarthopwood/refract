// SSR-renders the group over a seeded store: effects do not run, and zustand's server render only reads the
// initial state, so each case seeds what the hook returns.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { LeftoverWorktree } from '../../../shared/ipc-worktree-hygiene'
import { LeftoverWorktreesGroup } from './LeftoverWorktreesGroup'

interface Seed {
  items: LeftoverWorktree[]
  loaded: boolean
  loading: boolean
  loadError: string | null
  pending: LeftoverWorktree | null
  removing: boolean
  notice: string | null
}

const seeded = vi.hoisted(() => ({ value: null as unknown }))
vi.mock('@/state/leftover-worktrees-store', () => ({
  useLeftoverWorktreesStore: Object.assign(() => seeded.value, { getState: () => ({}) })
}))

const render = (seed: Partial<Seed> = {}): string => {
  seeded.value = { items: [], loaded: true, loading: false, loadError: null, pending: null, removing: false, notice: null, ...seed }
  return renderToStaticMarkup(createElement(LeftoverWorktreesGroup))
}

describe('LeftoverWorktreesGroup', () => {
  it('should say there are none once the scan answered with an empty list', () => {
    expect(render()).toContain('No leftover worktrees.')
  })

  it('should not claim there are none before the first scan answered', () => {
    const markup = render({ loaded: false })
    expect(markup).not.toContain('No leftover worktrees.')
    expect(markup).toContain('Looking for leftover worktrees')
  })

  it('should show the path, Project, size and work as text on each row', () => {
    const markup = render({
      items: [
        { projectId: 'p1', projectName: 'refract', kind: 'folder', name: 'calm-otter', path: 'C:/wt/calm-otter', sizeBytes: 2048, hasUncommittedWork: true, hasUnpushedWork: true },
        { projectId: 'p1', projectName: 'refract', kind: 'branch', name: 'brave-fox', path: null, sizeBytes: null, hasUncommittedWork: false, hasUnpushedWork: false }
      ]
    })
    expect(markup).toContain('C:/wt/calm-otter')
    expect(markup).toContain('Worktree folder · refract · 2.0 KB')
    expect(markup).toContain('Has uncommitted changes')
    expect(markup).toContain('Has commits that were not pushed')
    expect(markup).toContain('Branch · refract')
    expect(markup.match(/Remove…/g)).toHaveLength(2)
  })

  it('should show why a Remove was refused', () => {
    expect(render({ notice: 'calm-otter is no longer a leftover. Refresh the list.' })).toContain('calm-otter is no longer a leftover.')
  })
})
