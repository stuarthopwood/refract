import { describe, expect, it } from 'vitest'
import type { GitChangesGroupKind, GitChangesSnapshot } from '../../../../shared/model'
import { changedFilesUnder, explorerGroupOf, groupLookup } from './git-actions'

function snapshot(groups: Partial<Record<GitChangesGroupKind, string[]>>): GitChangesSnapshot {
  const entries = (kind: GitChangesGroupKind) => (groups[kind] ?? []).map((path) => ({ path })) as never
  return {
    header: {},
    groups: { conflicts: entries('conflicts'), staged: entries('staged'), changes: entries('changes'), untracked: entries('untracked') }
  } as unknown as GitChangesSnapshot
}

const none = groupLookup(null)

describe('explorerGroupOf', () => {
  it('Given a modified or untracked file with no snapshot, When placed, Then it falls back to the mark', () => {
    expect(explorerGroupOf('a.ts', 'modified', none)).toBe('changes')
    expect(explorerGroupOf('a.ts', 'untracked', none)).toBe('untracked')
    expect(explorerGroupOf('a.ts', 'staged', none)).toBe('staged')
    expect(explorerGroupOf('a.ts', 'added', none)).toBe('staged')
  })

  it('Given a renamed or deleted file with no snapshot, When placed, Then no group is guessed so Discard is not offered', () => {
    expect(explorerGroupOf('a.ts', 'renamed', none)).toBeNull()
    expect(explorerGroupOf('a.ts', 'deleted', none)).toBeNull()
  })

  it('Given a staged rename the snapshot lists as staged, When placed, Then it is staged, not changes', () => {
    const lookup = groupLookup(snapshot({ staged: ['b.ts'] }))
    expect(explorerGroupOf('b.ts', 'renamed', lookup)).toBe('staged')
  })

  it('Given a deleted file the snapshot lists in the worktree half, When placed, Then it is changes', () => {
    const lookup = groupLookup(snapshot({ changes: ['gone.ts'] }))
    expect(explorerGroupOf('gone.ts', 'deleted', lookup)).toBe('changes')
  })

  it('Given a partly staged file, When placed, Then the worktree half wins', () => {
    const lookup = groupLookup(snapshot({ staged: ['p.ts'], changes: ['p.ts'] }))
    expect(explorerGroupOf('p.ts', 'modified', lookup)).toBe('changes')
  })

  it('Given a conflicted, ignored or unchanged file, When placed, Then there is no group', () => {
    const lookup = groupLookup(snapshot({ conflicts: ['c.ts'] }))
    expect(explorerGroupOf('c.ts', 'conflicted', lookup)).toBeNull()
    expect(explorerGroupOf('c.ts', 'modified', lookup)).toBeNull()
    expect(explorerGroupOf('i.log', 'ignored', none)).toBeNull()
    expect(explorerGroupOf('x.ts', undefined, none)).toBeNull()
  })
})

describe('changedFilesUnder', () => {
  const statusMap = {
    'src/a.ts': 'modified',
    'src/ui/b.ts': 'untracked',
    'src/c.ts': 'staged',
    'src/d.ts': 'conflicted',
    'src/e.log': 'ignored',
    'src/f.ts': 'renamed',
    'srcx/g.ts': 'modified',
    'README.md': 'modified'
  } as const
  const lookup = groupLookup(snapshot({ staged: ['src/f.ts'] }))

  it('returns_exactly_the_changed_files_below_the_folder', () => {
    expect(changedFilesUnder('src', statusMap, lookup)).toEqual([
      { path: 'src/a.ts', group: 'changes' },
      { path: 'src/ui/b.ts', group: 'untracked' },
      { path: 'src/c.ts', group: 'staged' },
      { path: 'src/f.ts', group: 'staged' }
    ])
  })

  it('does_not_match_a_sibling_that_shares_the_folder_name_as_a_prefix', () => {
    expect(changedFilesUnder('srcx', statusMap, lookup)).toEqual([{ path: 'srcx/g.ts', group: 'changes' }])
  })

  it('treats_the_empty_folder_as_the_whole_worktree', () => {
    expect(changedFilesUnder('', statusMap, lookup)).toHaveLength(6)
  })

  it('leaves_out_a_renamed_file_the_snapshot_does_not_place', () => {
    expect(changedFilesUnder('src', statusMap, none).map((file) => file.path)).not.toContain('src/f.ts')
  })
})
