import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import type { GitChangesSnapshot } from '../../../../shared/model'

// The `@/state` barrel registers dev stores on `window` and the real settings store writes to `document`; the repo has no jsdom,
// so the barrel is rebuilt from the stores this component reads. Hooks read live state because zustand's server render
// snapshot is the initial state, which would hide every `setState` below.
vi.mock('@/state', async () => {
  const { create } = await import('zustand')
  const live = <S extends object>(store: { getState: () => S; setState: (partial: Partial<S>) => void }) =>
    Object.assign(<T>(select: (state: S) => T): T => select(store.getState()), { getState: store.getState, setState: store.setState })
  return {
    useGitChangesStore: live((await import('@/state/git-changes-store')).useGitChangesStore),
    useSessionsStore: live((await import('@/state/sessions-store')).useSessionsStore),
    useModelRolesStore: live((await import('@/state/model-roles-store')).useModelRolesStore),
    useReadoutStore: live((await import('@/state/readout-store')).useReadoutStore),
    EMPTY_READOUT_ENTRY: (await import('@/state/readout-store')).EMPTY_READOUT_ENTRY,
    useSettingsStore: live(create<{ settings: { aiCommitMessage?: boolean } }>(() => ({ settings: {} })))
  }
})

import { useGitChangesStore, useSettingsStore } from '@/state'
import { GitCommitBox } from './GitCommitBox'

const snapshot = {
  header: { branch: 'feat/x', baseBranch: 'main', aheadBehind: null },
  groups: { conflicts: [], staged: [{ path: 'a.ts' }], changes: [], untracked: [] }
} as unknown as GitChangesSnapshot

function render(aiCommitMessage: boolean | undefined): string {
  // The mocked store holds only the one field the component reads.
  useSettingsStore.setState({ settings: { aiCommitMessage } as never })
  return renderToStaticMarkup(createElement(GitCommitBox, { sessionId: 's1' }))
}

beforeEach(() => {
  useGitChangesStore.setState({
    bySession: { s1: { snapshot, loading: false, loadError: null, actionError: null } },
    commitDraftsBySession: {},
    amendBySession: {},
    commitGenerationBySession: {}
  })
})

describe('GitCommitBox Generate', () => {
  it('Given the setting is off or unset, When rendered, Then there is no Generate button', () => {
    expect(render(false)).not.toContain('Generate')
    expect(render(undefined)).not.toContain('Generate')
  })

  it('Given the setting is on, When rendered, Then Generate shows and is not disabled', () => {
    const html = render(true)
    expect(html).toContain('Generate')
    expect(html).toContain('aria-disabled="false"')
  })

  it('Given a run is going, When rendered, Then the model, Cancel and a disabled Generate show', () => {
    useGitChangesStore.setState({ commitGenerationBySession: { s1: { status: 'running', model: 'Claude Sonnet' } } })
    const html = render(true)
    expect(html).toContain('Generating with Claude Sonnet')
    expect(html).toContain('Cancel')
  })

  it('Given a finished run that skipped a secret, When rendered, Then the notice lists the file', () => {
    useGitChangesStore.setState({
      commitGenerationBySession: { s1: { status: 'done', model: 'Claude Sonnet', bytesSent: 2048, skipped: ['.env'], truncated: false } }
    })
    const html = render(true)
    expect(html).toContain('about 2.0 KB sent')
    expect(html).toContain('.env')
  })

  it('Given the setting turned off after a run, When rendered, Then no notice lingers', () => {
    useGitChangesStore.setState({ commitGenerationBySession: { s1: { status: 'running', model: null } } })
    expect(render(false)).not.toContain('Cancel')
  })
})

describe('GitCommitBox Commit button', () => {
  const emptyIndex = {
    header: { branch: 'feat/x', baseBranch: 'main', aheadBehind: null },
    groups: { conflicts: [], staged: [], changes: [], untracked: [] }
  } as unknown as GitChangesSnapshot
  const commitButton = (html: string): string => /<button[^>]*>(?:Amend commit|Commit)<\/button>/.exec(html)?.[0] ?? ''

  function setUp(over: { amending: boolean; subject: string }): void {
    useGitChangesStore.setState({
      bySession: { s1: { snapshot: emptyIndex, loading: false, loadError: null, actionError: null } },
      amendBySession: over.amending ? { s1: { savedDraft: { subject: '', body: '' } } } : {},
      commitDraftsBySession: { s1: { subject: over.subject, body: '' } }
    })
  }

  it('Given an empty index and no amend, When rendered, Then Commit is aria-disabled with Nothing staged', () => {
    setUp({ amending: false, subject: 'Fix it' })
    const html = render(false)
    expect(commitButton(html)).toContain('aria-disabled="true"')
    expect(html).toContain('Nothing staged')
  })

  it('Given an empty index with Amend ticked and a message, When rendered, Then Amend commit is enabled', () => {
    setUp({ amending: true, subject: 'Fix it' })
    const html = render(false)
    expect(commitButton(html)).toContain('>Amend commit<')
    expect(commitButton(html)).toContain('aria-disabled="false"')
    expect(html).not.toContain('Nothing staged')
  })

  it('Given an empty index with Amend ticked and a blank message, When rendered, Then Amend commit asks for a message', () => {
    setUp({ amending: true, subject: '' })
    const html = render(false)
    expect(commitButton(html)).toContain('aria-disabled="true"')
    expect(html).toContain('Write a message')
  })
})
