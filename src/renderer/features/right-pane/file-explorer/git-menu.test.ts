// #1842 FR-325: which Git items an Explorer row offers, and exactly which paths each item takes.
import { describe, expect, it } from 'vitest'
import type { GitStatusMap } from '../../../../shared/model'
import { explorerGitItems, explorerGitTargets } from './git-menu'

const keys = (node: Parameters<typeof explorerGitItems>[0], map?: GitStatusMap) => explorerGitItems(node, map).map((item) => item.key)
const file = (gitStatus?: Parameters<typeof explorerGitItems>[0]['gitStatus']) => ({ kind: 'file', path: 'src/a.ts', gitStatus })
const folder = (path = 'd') => ({ kind: 'folder', path })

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
  it.each(['modified', 'deleted', 'renamed', 'untracked'] as const)('Given a %s file, When the row opens, Then it offers Stage and Discard', (mark) => {
    expect(keys(file(mark))).toEqual(['stage', 'discard'])
  })

  it.each(['staged', 'added'] as const)('Given a %s file, When the row opens, Then it offers Unstage and Discard', (mark) => {
    expect(keys(file(mark))).toEqual(['unstage', 'discard'])
  })

  it.each([undefined, 'conflicted', 'ignored'] as const)('Given a %s file, When the row opens, Then it offers nothing', (mark) => {
    expect(keys(file(mark))).toEqual([])
  })

  it('Given a file row, When labelled, Then the labels are the file wording', () => {
    expect(explorerGitItems(file('modified'), undefined).map((item) => item.label)).toEqual(['Stage', 'Discard changes'])
  })

  it('Given a folder holding changed, untracked and staged files, When the row opens, Then it offers all three with folder wording', () => {
    expect(explorerGitItems(folder(), MIXED).map((item) => [item.key, item.label])).toEqual([
      ['stage', 'Stage folder'],
      ['unstage', 'Unstage folder'],
      ['discard', 'Discard folder changes']
    ])
  })

  it('Given a folder holding only staged files, When the row opens, Then Stage is absent', () => {
    expect(keys(folder(), { 'd/c.ts': 'staged' })).toEqual(['unstage', 'discard'])
  })

  it('Given a folder holding only an untracked file, When the row opens, Then Unstage is absent', () => {
    expect(keys(folder(), { 'd/b.ts': 'untracked' })).toEqual(['stage', 'discard'])
  })

  it('Given a folder holding only conflicted and ignored files, When the row opens, Then it offers nothing', () => {
    expect(keys(folder(), { 'd/x.ts': 'conflicted', 'd/i.ts': 'ignored' })).toEqual([])
  })

  it('Given a folder with no status map yet, When the row opens, Then it offers nothing', () => {
    expect(keys(folder(), undefined)).toEqual([])
  })

  it('Given a changed file in a sibling whose name shares the prefix, When the folder row opens, Then the sibling does not count', () => {
    expect(keys(folder('d'), { 'd2/z.ts': 'modified' })).toEqual([])
  })
})

describe('explorerGitTargets', () => {
  it('Given a modified file, When targeted, Then Stage takes the file and Discard takes the changes group', () => {
    expect(explorerGitTargets(file('modified'), undefined)).toEqual({
      stage: ['src/a.ts'],
      unstage: [],
      discard: { group: 'changes', paths: ['src/a.ts'], rest: [] }
    })
  })

  it('Given a staged file, When targeted, Then only Unstage takes it and Discard takes the staged group', () => {
    expect(explorerGitTargets(file('staged'), undefined)).toEqual({
      stage: [],
      unstage: ['src/a.ts'],
      discard: { group: 'staged', paths: ['src/a.ts'], rest: [] }
    })
  })

  it('Given an untracked file, When targeted, Then Stage takes it and Discard takes the untracked group', () => {
    expect(explorerGitTargets(file('untracked'), undefined)).toEqual({
      stage: ['src/a.ts'],
      unstage: [],
      discard: { group: 'untracked', paths: ['src/a.ts'], rest: [] }
    })
  })

  it('Given a file row, When targeted, Then the folder status map is ignored in favour of the row mark', () => {
    expect(explorerGitTargets(file('modified'), { 'src/other.ts': 'staged' }).unstage).toEqual([])
  })

  it.each([undefined, 'conflicted', 'ignored'] as const)('Given a %s file, When targeted, Then every action is empty', (mark) => {
    expect(explorerGitTargets(file(mark), undefined)).toEqual({ stage: [], unstage: [], discard: null })
  })

  it('Given a mixed folder, When targeted, Then Stage takes changed and untracked, Unstage takes staged, and nothing outside the folder', () => {
    const targets = explorerGitTargets(folder(), MIXED)
    expect(targets.stage).toEqual(['d/a.ts', 'd/b.ts'])
    expect(targets.unstage).toEqual(['d/c.ts'])
  })

  it('Given a mixed folder, When Discard is targeted, Then one confirmation carries every group, changes first, with no conflicted or ignored paths', () => {
    expect(explorerGitTargets(folder(), MIXED).discard).toEqual({
      group: 'changes',
      paths: ['d/a.ts'],
      rest: [
        { group: 'staged', paths: ['d/c.ts'] },
        { group: 'untracked', paths: ['d/b.ts'] }
      ]
    })
  })

  it('Given a folder with only untracked files, When Discard is targeted, Then the untracked group leads with an empty rest', () => {
    expect(explorerGitTargets(folder(), { 'd/b.ts': 'untracked' }).discard).toEqual({ group: 'untracked', paths: ['d/b.ts'], rest: [] })
  })

  it('Given the project root folder, When targeted, Then every changed file in the tree is included', () => {
    expect(explorerGitTargets(folder(''), MIXED).stage).toEqual(['d/a.ts', 'd2/z.ts', 'e/y.ts', 'd/b.ts'])
  })

  it('Given a folder with no changes, When targeted, Then every action is empty', () => {
    expect(explorerGitTargets(folder('clean'), MIXED)).toEqual({ stage: [], unstage: [], discard: null })
  })
})
