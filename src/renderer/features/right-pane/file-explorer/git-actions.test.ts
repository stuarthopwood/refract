import { describe, expect, it } from 'vitest'
import { changedFilesUnder, explorerGitActions } from './git-actions'

describe('explorerGitActions', () => {
  it('offers_stage_and_discard_for_a_changed_or_untracked_file', () => {
    for (const mark of ['modified', 'deleted', 'renamed', 'untracked'] as const) {
      expect(explorerGitActions(mark)).toMatchObject({ stage: true, unstage: false, discard: true })
    }
    expect(explorerGitActions('untracked').discardGroup).toBe('untracked')
    expect(explorerGitActions('modified').discardGroup).toBe('changes')
  })

  it('offers_unstage_and_discard_for_a_staged_file', () => {
    expect(explorerGitActions('staged')).toEqual({ stage: false, unstage: true, discard: true, discardGroup: 'staged' })
    expect(explorerGitActions('added').unstage).toBe(true)
  })

  it('offers_nothing_for_conflicted_ignored_or_unchanged', () => {
    for (const mark of ['conflicted', 'ignored', undefined] as const) {
      expect(explorerGitActions(mark)).toEqual({ stage: false, unstage: false, discard: false, discardGroup: null })
    }
  })
})

describe('changedFilesUnder', () => {
  const statusMap = {
    'src/a.ts': 'modified',
    'src/ui/b.ts': 'untracked',
    'src/c.ts': 'staged',
    'src/d.ts': 'conflicted',
    'src/e.log': 'ignored',
    'srcx/f.ts': 'modified',
    'README.md': 'modified'
  } as const

  it('returns_exactly_the_changed_files_below_the_folder', () => {
    expect(changedFilesUnder('src', statusMap)).toEqual([
      { path: 'src/a.ts', group: 'changes' },
      { path: 'src/ui/b.ts', group: 'untracked' },
      { path: 'src/c.ts', group: 'staged' }
    ])
  })

  it('does_not_match_a_sibling_that_shares_the_folder_name_as_a_prefix', () => {
    expect(changedFilesUnder('srcx', statusMap)).toEqual([{ path: 'srcx/f.ts', group: 'changes' }])
  })

  it('treats_the_empty_folder_as_the_whole_worktree', () => {
    expect(changedFilesUnder('', statusMap)).toHaveLength(5)
  })
})
