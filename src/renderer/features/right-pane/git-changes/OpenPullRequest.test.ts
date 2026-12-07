// Renders to a string (no jsdom). Hooks read live state because zustand's server snapshot is the initial state.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import type { SessionPullRequest } from '../../../../shared/model'

vi.mock('@/state', async () => {
  const live = <S extends object>(store: { getState: () => S; setState: (partial: Partial<S>) => void }) =>
    Object.assign(<T>(select: (state: S) => T): T => select(store.getState()), { getState: store.getState, setState: store.setState })
  return {
    useGitChangesStore: live((await import('@/state/git-changes-store')).useGitChangesStore),
    useReadoutStore: live((await import('@/state/readout-store')).useReadoutStore),
    EMPTY_READOUT_ENTRY: (await import('@/state/readout-store')).EMPTY_READOUT_ENTRY
  }
})

import { EMPTY_READOUT_ENTRY, useReadoutStore } from '@/state'
import { OpenPullRequest } from './OpenPullRequest'

const pullRequest = { number: 42, url: 'https://github.com/o/r/pull/42', state: 'open', checks: null, linkedIssues: [] } as SessionPullRequest

function render(disabledReason: string | null = null): string {
  return renderToStaticMarkup(createElement(OpenPullRequest, { sessionId: 's1', base: 'main', disabledReason }))
}

beforeEach(() => {
  useReadoutStore.setState({ bySession: {} })
})

describe('OpenPullRequest', () => {
  it('Given a branch with no pull request, When rendered, Then the Open PR button shows and there is no link', () => {
    const html = render()
    expect(html).toContain('Open PR')
    expect(html).not.toContain('href=')
  })

  it('Given the readout has a pull request, When rendered, Then the PR link replaces the Open PR button', () => {
    useReadoutStore.setState({ bySession: { s1: { ...EMPTY_READOUT_ENTRY, readout: { ...EMPTY_READOUT_ENTRY.readout, pullRequest } } } })
    const html = render()
    expect(html).toContain('PR #')
    expect(html).toContain('42')
    expect(html).toContain('href="https://github.com/o/r/pull/42"')
    expect(html).not.toContain('Open PR')
  })

  it('Given a pull request on another Session only, When rendered, Then this Session still offers Open PR', () => {
    useReadoutStore.setState({ bySession: { s2: { ...EMPTY_READOUT_ENTRY, readout: { ...EMPTY_READOUT_ENTRY.readout, pullRequest } } } })
    expect(render()).toContain('Open PR')
  })

  it('Given a reason Open PR cannot run, When rendered, Then the button is aria-disabled and says why', () => {
    const html = render('Resolve conflicts first')
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('title="Resolve conflicts first"')
  })
})
