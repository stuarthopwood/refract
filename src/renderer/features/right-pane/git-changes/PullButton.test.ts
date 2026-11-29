// #1169 FR-320: the three visible states of the Pull button. The repo has no jsdom, so it renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

// `PullButton.tsx` imports the store barrel and the sync store; the presentational half needs neither.
vi.mock('@/state', () => ({ useGitChangesStore: () => undefined, useSessionsStore: () => undefined }))
vi.mock('@/state/sync-store', () => ({ acquireSyncTriggers: () => () => undefined, useSyncStore: () => undefined }))
import { TooltipProvider } from '@/components/ui/tooltip'
import { PullButtonView } from './PullButton'

function render(props: Partial<Parameters<typeof PullButtonView>[0]> = {}): string {
  const full = { behind: 3, defaultBranch: 'main', branch: 'feat/x', pulling: false, blockedReason: null, onPull: () => undefined, ...props }
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(PullButtonView, full)))
}

describe('PullButtonView', () => {
  it('Given a branch behind and nothing blocking, When rendered, Then it shows Pull (n) and is actionable', () => {
    const html = render()
    expect(html).toContain('Pull (3)')
    expect(html).not.toContain('aria-disabled="true"')
    expect(html).not.toContain('aria-busy="true"')
  })

  it('Given a Pull in flight, When rendered, Then it reads Pulling…, is busy and inert, and drops the count', () => {
    const html = render({ pulling: true })
    expect(html).toContain('Pulling…')
    expect(html).not.toContain('Pull (3)')
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('aria-disabled="true"')
  })

  it('Given a dirty worktree, When rendered, Then it stays focusable but aria-disabled and describes why to a screen reader', () => {
    const html = render({ blockedReason: 'dirty' })
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('aria-describedby=')
    expect(html).toContain('This worktree has uncommitted changes. Commit or discard them first.')
    expect(html).not.toMatch(/\sdisabled(=|\s|>)/)
  })

  it('Given a running turn, When rendered, Then the hidden description names the turn', () => {
    expect(render({ blockedReason: 'turn-running' })).toContain('The agent is working. Pull when its turn ends.')
  })

  it('Given no block, When rendered, Then the description still names the merge', () => {
    const html = render()
    expect(html).toContain('aria-describedby=')
    expect(html).toContain('Merge 3 new commits from origin/main into this branch.')
  })

  it('Given a known default branch, When rendered, Then the accessible name says what the button does', () => {
    expect(render()).toContain('aria-label="Pull (3): merge 3 commits from origin/main into feat/x"')
  })

  it('Given an unknown default branch, When rendered, Then it never reads origin/the default branch', () => {
    expect(render({ defaultBranch: null })).not.toContain('origin/the default')
  })
})
