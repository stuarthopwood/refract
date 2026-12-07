import { describe, expect, it } from 'vitest'
import type { LeftoverWorktree } from '../../../shared/ipc-worktree-hygiene'
import { leftoverDetail, leftoverKey, leftoverMarkers, leftoverTitle, removeConfirmCopy } from './leftover-worktrees-model'

const folder = (over: Partial<LeftoverWorktree> = {}): LeftoverWorktree => ({
  projectId: 'p1',
  projectName: 'refract',
  kind: 'folder',
  name: 'calm-otter',
  path: 'C:/wt/refract/calm-otter',
  sizeBytes: 3 * 1024 * 1024,
  hasUncommittedWork: false,
  hasUnpushedWork: false,
  ...over
})
const branch = (over: Partial<LeftoverWorktree> = {}): LeftoverWorktree => folder({ kind: 'branch', name: 'brave-fox', path: null, sizeBytes: null, ...over })

describe('leftover-worktrees-model', () => {
  it('should title a folder by its path and a branch by its name', () => {
    expect(leftoverTitle(folder())).toBe('C:/wt/refract/calm-otter')
    expect(leftoverTitle(branch())).toBe('brave-fox')
  })

  it('should name the kind, the Project and the size, and leave out a size that is unknown', () => {
    expect(leftoverDetail(folder())).toBe('Worktree folder · refract · 3.0 MB')
    expect(leftoverDetail(folder({ sizeBytes: null }))).toBe('Worktree folder · refract')
    expect(leftoverDetail(branch())).toBe('Branch · refract')
  })

  it('should tell a folder and a branch of the same name apart', () => {
    expect(leftoverKey(folder({ name: 'x' }))).not.toBe(leftoverKey(branch({ name: 'x' })))
  })

  it('should list each kind of work as text so colour is never the only signal', () => {
    expect(leftoverMarkers(folder())).toEqual([])
    expect(leftoverMarkers(folder({ hasUnpushedWork: true })).map((m) => m.marker)).toEqual(['unpushed'])
    expect(leftoverMarkers(folder({ hasUncommittedWork: true, hasUnpushedWork: true })).map((m) => m.text)).toEqual([
      'Has uncommitted changes',
      'Has commits that were not pushed'
    ])
  })

  it('should word the confirm like the Session delete for work it would lose', () => {
    const copy = removeConfirmCopy(folder({ hasUncommittedWork: true, hasUnpushedWork: true }))
    expect(copy.title).toBe('Remove worktree folder calm-otter?')
    expect(copy.losses).toEqual(['Uncommitted files will be lost', 'Commits not pushed will be lost'])
    expect(copy.description).not.toContain('Nothing uncommitted')
  })

  it('should confirm a clean leftover with a simpler message and no losses', () => {
    const copy = removeConfirmCopy(branch())
    expect(copy.title).toBe('Remove branch brave-fox?')
    expect(copy.losses).toEqual([])
    expect(copy.description).toContain('Nothing uncommitted or unpushed was found.')
  })
})
