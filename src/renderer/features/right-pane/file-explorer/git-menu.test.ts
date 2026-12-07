// #1842 FR-325: which Git items an Explorer row offers, exactly which paths each item takes, and what choosing one does.
import { describe, expect, it } from 'vitest'
import type { GitChangesGroupKind, GitChangesSnapshot, GitStatusMap } from '../../../../shared/model'
import { groupLookup } from './git-actions'
import { explorerGitCommand, explorerGitItems, explorerGitTargets } from './git-menu'

type Node = Parameters<typeof explorerGitItems>[0]

function lookupOf(groups: Partial<Record<GitChangesGroupKind, string[]>>) {
  const entries = (kind: GitChangesGroupKind) => (groups[kind] ?? []).map((path) => ({ path }))
  return groupLookup({
    header: {},
    groups: { conflicts: entries('conflicts'), staged: entries('staged'), changes: entries('changes'), untracked: entries('untracked') }
  } as unknown as GitChangesSnapshot)
}

const empty = groupLookup(null)
const keys = (node: Node, map?: GitStatusMap, lookup = empty) => explorerGitItems(node, map, lookup).map((item) => item.key)
const file = (gitStatus?: Node['gitStatus']): Node => ({ kind: 'file', path: 'src/a.ts', gitStatus })
const folder = (path: string): Node => ({ kind: 'folder', path })

const MIXED: GitStatusMap = {
  'd/a.ts': 'modified',
  'd/b.ts': 'untracked',
  'd/c.ts': 'staged',
  'd/x.ts': 'conflicted',
  'd/i.ts': 'ignored',
  'd2/z.ts': 'modified',
  'e/y.ts': 'modified'
}

describe('explorerGitItems', () => {
  it.each(['modified', 'untracked'] as const)('Given a %s file, When the row opens, Then it offers Stage and Discard', (mark) => {
    expect(keys(file(mark))).toEqual(['stage', 'discard'])
  })

  it.each(['staged', 'added'] as const)('Given a %s file, When the row opens, Then it offers Unstage and Discard', (mark) => {
    expect(keys(file(mark))).toEqual(['unstage', 'discard'])
  })

  it('Given a renamed file the snapshot lists as staged, When the row opens, Then it offers Unstage and Discard', () => {
    expect(keys(file('renamed'), undefined, lookupOf({ staged: ['src/a.ts'] }))).toEqual(['unstage', 'discard'])
  })

  it.each(['renamed', 'deleted'] as const)('Given a %s file the snapshot cannot place, When the row opens, Then it offers nothing', (mark) => {
    expect(keys(file(mark))).toEqual([])
  })

  it.each([undefined, 'conflicted', 'ignored'] as const)('Given a %s file, When the row opens, Then it offers nothing', (mark) => {
    expect(keys(file(mark))).toEqual([])
  })

  it('Given a folder, When the row opens, Then the labels name the folder and Discard says "Discard folder changes"', () => {
    const labels = explorerGitItems(folder('d'), MIXED, empty).map((item) => item.label)
    expect(labels).toEqual(['Stage folder', 'Unstage folder', 'Discard folder changes'])
  })

  it('Given a folder with no changes, When the row opens, Then it offers nothing', () => {
    expect(keys(folder('clean'), MIXED)).toEqual([])
  })
})

describe('explorerGitTargets', () => {
  it('Given a folder with mixed files, When targeted, Then each action takes exactly its files', () => {
    const targets = explorerGitTargets(folder('d'), MIXED, empty)
    expect(targets.stage).toEqual(['d/a.ts', 'd/b.ts'])
    expect(targets.unstage).toEqual(['d/c.ts'])
    expect(targets.discard).toEqual({
      group: 'changes',
      paths: ['d/a.ts'],
      rest: [
        { group: 'staged', paths: ['d/c.ts'] },
        { group: 'untracked', paths: ['d/b.ts'] }
      ]
    })
  })

  it('Given a folder with only untracked files, When Discard is targeted, Then the untracked group leads with an empty rest', () => {
    const targets = explorerGitTargets(folder('d'), { 'd/b.ts': 'untracked' }, empty)
    expect(targets.discard).toEqual({ group: 'untracked', paths: ['d/b.ts'], rest: [] })
  })

  it('Given the project root folder, When targeted, Then every changed file in the tree is included', () => {
    expect(explorerGitTargets(folder(''), MIXED, empty).stage).toEqual(['d/a.ts', 'd2/z.ts', 'e/y.ts', 'd/b.ts'])
  })

  it('Given a folder with no changes, When targeted, Then every action is empty', () => {
    expect(explorerGitTargets(folder('clean'), MIXED, empty)).toEqual({ stage: [], unstage: [], discard: null })
  })
})

describe('explorerGitCommand', () => {
  const targets = explorerGitTargets(folder('d'), MIXED, empty)

  it('Given Stage, When chosen, Then it runs the stage path action on the stage paths', () => {
    expect(explorerGitCommand(targets, 'stage')).toEqual({ type: 'path', action: 'stage', paths: ['d/a.ts', 'd/b.ts'] })
  })

  it('Given Unstage, When chosen, Then it runs the unstage path action on the staged paths', () => {
    expect(explorerGitCommand(targets, 'unstage')).toEqual({ type: 'path', action: 'unstage', paths: ['d/c.ts'] })
  })

  it('Given Discard, When chosen, Then it asks for confirmation instead of running', () => {
    expect(explorerGitCommand(targets, 'discard')).toEqual({ type: 'discard', request: targets.discard })
  })

  it('Given Discard with no files, When chosen, Then there is nothing to do', () => {
    expect(explorerGitCommand({ stage: [], unstage: [], discard: null }, 'discard')).toBeNull()
  })
})
