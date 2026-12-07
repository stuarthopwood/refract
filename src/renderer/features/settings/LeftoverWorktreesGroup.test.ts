// SSR-renders the group over a seeded store: effects do not run, and zustand's server render only reads the
// initial state, so each case seeds what the hook returns. Radix portals render nothing on the server, so the
// dialog is a stand-in that prints its body when open, and Button records its props so a click can be replayed.
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LeftoverWorktree } from '../../../shared/ipc-worktree-hygiene'
import { LeftoverWorktreesGroup } from './LeftoverWorktreesGroup'

interface Seed {
  items: LeftoverWorktree[]
  failedProjects: { projectId: string; message: string }[]
  loaded: boolean
  loading: boolean
  loadError: string | null
  pending: LeftoverWorktree | null
  removing: boolean
  notice: string | null
  status: string | null
}

const hoisted = vi.hoisted(() => ({
  seeded: null as unknown,
  askRemove: vi.fn(),
  buttons: new Map<string, { onClick?: (event: unknown) => void }>()
}))
vi.mock('@/state/leftover-worktrees-store', () => ({
  useLeftoverWorktreesStore: Object.assign(() => hoisted.seeded, { getState: () => ({ askRemove: hoisted.askRemove }) })
}))
vi.mock('@/components/ui/button', () => ({
  Button: (props: { id: string; onClick?: (event: unknown) => void; children: ReactNode; 'aria-label'?: string; 'aria-describedby'?: string }) => {
    hoisted.buttons.set(props.id, props)
    return createElement('button', { id: props.id, 'aria-label': props['aria-label'], 'aria-describedby': props['aria-describedby'] }, props.children)
  }
}))
vi.mock('@/components/ConfirmAlertDialog', () => ({
  ConfirmAlertDialog: (props: { open: boolean; title: string; description: string; children?: ReactNode }) =>
    props.open ? createElement('dialog', null, createElement('h2', null, props.title), createElement('p', null, props.description), props.children) : null
}))

const render = (seed: Partial<Seed> = {}): string => {
  hoisted.seeded = { items: [], failedProjects: [], loaded: true, loading: false, loadError: null, pending: null, removing: false, notice: null, status: null, ...seed }
  return renderToStaticMarkup(createElement(LeftoverWorktreesGroup))
}

const folder: LeftoverWorktree = { projectId: 'p1', projectName: 'refract', kind: 'folder', name: 'calm-otter', path: 'C:/wt/calm-otter', sizeBytes: 2048, hasUncommittedWork: true, hasUnpushedWork: true }
const branch: LeftoverWorktree = { projectId: 'p1', projectName: 'refract', kind: 'branch', name: 'brave-fox', path: null, sizeBytes: null, hasUncommittedWork: false, hasUnpushedWork: false }

describe('LeftoverWorktreesGroup', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('should say there are none once the scan answered with an empty list', () => {
    expect(render()).toContain('No leftover worktrees.')
  })

  it('should not claim there are none before the first scan answered', () => {
    const markup = render({ loaded: false })
    expect(markup).not.toContain('No leftover worktrees.')
    expect(markup).toContain('Looking for leftover worktrees')
  })

  it('should name the Projects that could not be scanned and never say every worktree belongs to a Session', () => {
    const markup = render({ failedProjects: [{ projectId: 'p2', message: 'unreadable' }] })
    expect(markup).toContain('p2 (unreadable)')
    expect(markup).toContain('data-tone="error"')
    expect(markup).not.toContain('belongs to a Session')
  })

  it('should not claim there are none when the scan failed after the list had loaded', () => {
    const markup = render({ loadError: 'git failed' })
    expect(markup).toContain('git failed')
    expect(markup).not.toContain('No leftover worktrees.')
  })

  it('should show the path, Project, size and work as text on each row', () => {
    const markup = render({ items: [folder, branch] })
    expect(markup).toContain('C:/wt/calm-otter')
    expect(markup).toContain('Worktree folder · refract · 2.0 KB')
    expect(markup).toContain('Has uncommitted changes')
    expect(markup).toContain('Has commits that were not pushed')
    expect(markup).toContain('Branch · refract')
    expect(markup.match(/Remove…/g)).toHaveLength(2)
  })

  it('should name each Remove after its row and describe it with the work it would lose', () => {
    const markup = render({ items: [folder, branch] })
    expect(markup).toContain('aria-label="Remove C:/wt/calm-otter"')
    expect(markup).toContain('aria-describedby="leftover-worktree-0-description leftover-worktree-0-markers"')
    expect(markup).toContain('id="leftover-worktree-0-markers"')
    expect(markup).toContain('aria-label="Remove brave-fox"')
    expect(markup).toContain('aria-describedby="leftover-worktree-1-description"')
    expect(markup).not.toContain('leftover-worktree-1-markers')
  })

  it('should render the rows as a labelled list of items', () => {
    expect(render({ items: [folder] })).toMatch(/<ul role="list" aria-label="Leftover worktrees"[^>]*><li /)
  })

  it('should keep a polite status region mounted, empty until there is an outcome to announce', () => {
    expect(render({ loaded: false })).toContain('<div role="status" aria-live="polite"></div>')
    expect(render({ items: [branch], status: 'Removed calm-otter' })).toMatch(/role="status" aria-live="polite"><p[^>]*>Removed calm-otter/)
    expect(render()).toMatch(/role="status" aria-live="polite"><p[^>]*>No leftover worktrees\./)
  })

  it('should show why a Remove was refused', () => {
    expect(render({ notice: 'calm-otter is no longer a leftover. Refresh the list.' })).toContain('calm-otter is no longer a leftover.')
  })

  it('should list what a leftover holding work would lose in the open confirm', () => {
    const markup = render({ items: [folder], pending: folder })
    expect(markup).toContain('Uncommitted files will be lost')
    expect(markup).toContain('Commits not pushed will be lost')
  })

  it('should list no losses in the confirm for a clean leftover', () => {
    const markup = render({ items: [branch], pending: branch })
    expect(markup).toContain('Nothing uncommitted or unpushed was found.')
    expect(markup).not.toContain('will be lost')
  })

  it('should only ask for the confirm when Remove is clicked and send nothing', () => {
    const send = vi.fn()
    vi.stubGlobal('window', { refract: { sessions: { removeLeftoverWorktree: send } } })
    render({ items: [folder] })
    hoisted.buttons.get('leftover-worktree-0-remove')?.onClick?.({ currentTarget: {} })
    expect(hoisted.askRemove).toHaveBeenCalledWith(folder)
    expect(send).not.toHaveBeenCalled()
  })
})
