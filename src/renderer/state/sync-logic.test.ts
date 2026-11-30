import { describe, expect, it } from 'vitest'
import {
  EMPTY_SYNC_ENTRY,
  buildMergePrompt,
  conflictNoticeText,
  effectiveBlockedReason,
  entryAfterPull,
  entryAfterPullError,
  entryAfterStatus,
  pullAnnouncement,
  pullDisabledReason,
  pullLabel,
  pullTooltip,
  pullVisible
} from './sync-logic'

const behind3 = { ...EMPTY_SYNC_ENTRY, behind: 3, defaultBranch: 'main' }

describe('pullVisible', () => {
  it('Given no count yet, When checked, Then the button stays hidden', () => {
    expect(pullVisible(EMPTY_SYNC_ENTRY)).toBe(false)
  })

  it('Given zero commits behind, When checked, Then the button stays hidden', () => {
    expect(pullVisible({ ...behind3, behind: 0 })).toBe(false)
  })

  it('Given the Session is on the default branch, When behind, Then the button stays hidden', () => {
    expect(pullVisible({ ...behind3, onDefault: true })).toBe(false)
  })

  it('Given a feature branch behind the default, When checked, Then the button shows', () => {
    expect(pullVisible(behind3)).toBe(true)
  })
})

describe('effectiveBlockedReason', () => {
  const base = { entryBlocked: null, sessionStatus: 'idle' as const, trackedChanges: 0 }

  it('Given a running turn, When there are also changes, Then the turn outranks the dirty worktree', () => {
    expect(effectiveBlockedReason({ ...base, sessionStatus: 'working', trackedChanges: 2 })).toBe('turn-running')
  })

  it('Given a Session waiting on the user, When checked, Then Pull is blocked as a turn in progress', () => {
    expect(effectiveBlockedReason({ ...base, sessionStatus: 'needs-you' })).toBe('turn-running')
  })

  it('Given tracked changes in the live snapshot, When the stored reason is empty, Then it reads dirty', () => {
    expect(effectiveBlockedReason({ ...base, trackedChanges: 1 })).toBe('dirty')
  })

  it('Given a committed worktree, When the stored reason still says dirty, Then the live snapshot wins and Pull unblocks', () => {
    expect(effectiveBlockedReason({ ...base, entryBlocked: 'dirty', trackedChanges: 0 })).toBeNull()
  })

  it('Given no snapshot loaded, When the stored reason says dirty, Then it stays dirty', () => {
    expect(effectiveBlockedReason({ ...base, entryBlocked: 'dirty', trackedChanges: null })).toBe('dirty')
  })

  it('Given no snapshot and a stale turn-running reason, When the turn has ended, Then it clears', () => {
    expect(effectiveBlockedReason({ ...base, entryBlocked: 'turn-running', trackedChanges: null })).toBeNull()
  })
})

describe('labels and tooltips', () => {
  it('Given a count, When idle, Then the label carries it', () => {
    expect(pullLabel({ behind: 4, pulling: false })).toBe('Pull (4)')
  })

  it('Given a Pull in flight, When labelled, Then it reads Pulling…', () => {
    expect(pullLabel({ behind: 4, pulling: true })).toBe('Pulling…')
  })

  it('Given one commit, When the tooltip is built, Then the noun is singular and names the origin branch', () => {
    expect(pullTooltip({ behind: 1, defaultBranch: 'main', blockedReason: null })).toBe('Merge 1 new commit from origin/main into this branch.')
  })

  it('Given a blocked Pull, When the tooltip is built, Then it appends the reason', () => {
    expect(pullTooltip({ behind: 2, defaultBranch: 'develop', blockedReason: 'dirty' })).toBe(
      `Merge 2 new commits from origin/develop into this branch. ${pullDisabledReason('dirty')}`
    )
  })

  it('Given no block, When the reason is read, Then it is null', () => {
    expect(pullDisabledReason(null)).toBeNull()
  })
})

describe('conflict notice and agent prompt', () => {
  it('Given conflicting files, When the notice is built, Then it names them and says the merge was aborted', () => {
    expect(conflictNoticeText(['a.ts', 'b/c.ts'], 'main')).toBe('Merging origin/main hit conflicts in 2 files and was aborted: a.ts, b/c.ts.')
  })

  it('Given one file, When the notice is built, Then the noun is singular', () => {
    expect(conflictNoticeText(['a.ts'], 'main')).toContain('1 file and')
  })

  it('Given a conflict, When the prompt is built, Then it asks to merge origin/<default> and resolve conflicts, naming the files', () => {
    const prompt = buildMergePrompt('main', ['a.ts'])
    expect(prompt).toContain('Merge origin/main into this branch and resolve any conflicts')
    expect(prompt).toContain('a.ts')
  })
})

describe('pullAnnouncement', () => {
  it('Given a fast-forward, When announced, Then it says fast-forwarded', () => {
    expect(pullAnnouncement({ status: 'merged', mode: 'fast-forward', commits: 2, defaultBranch: 'main' })).toBe('Fast-forwarded 2 commits from origin/main')
  })

  it('Given a merge commit, When announced, Then it says merged', () => {
    expect(pullAnnouncement({ status: 'merged', mode: 'merge', commits: 1, defaultBranch: 'main' })).toBe('Merged 1 commit from origin/main')
  })

  it('Given nothing to pull, When announced, Then it says up to date', () => {
    expect(pullAnnouncement({ status: 'up-to-date', defaultBranch: 'main' })).toBe('Already up to date with origin/main')
  })

  it('Given a blocked Pull, When announced, Then it carries the reason', () => {
    expect(pullAnnouncement({ status: 'blocked', reason: 'turn-running', defaultBranch: 'main' })).toContain('The agent is working')
  })

  it('Given a conflict, When announced, Then the notice speaks for itself and this returns null', () => {
    expect(pullAnnouncement({ status: 'conflict', files: ['a.ts'], defaultBranch: 'main' })).toBeNull()
  })
})

describe('entry transitions', () => {
  it('Given a failed count, When applied, Then the last good figure stays', () => {
    const next = entryAfterStatus(behind3, { behind: null, defaultBranch: 'main', onDefault: false, blockedReason: null })
    expect(next.behind).toBe(3)
  })

  it('Given a fresh count, When applied, Then it replaces the figure and the blocked reason', () => {
    const next = entryAfterStatus(behind3, { behind: 5, defaultBranch: 'trunk', onDefault: false, blockedReason: 'dirty' })
    expect(next).toMatchObject({ behind: 5, defaultBranch: 'trunk', blockedReason: 'dirty' })
  })

  it('Given a merge, When applied, Then the count clears and Pull is no longer pulling', () => {
    const next = entryAfterPull({ ...behind3, pulling: true }, { status: 'merged', mode: 'merge', commits: 3, defaultBranch: 'main' })
    expect(next).toMatchObject({ behind: 0, pulling: false, conflict: null, error: null })
  })

  it('Given a conflict, When applied, Then the files are kept and the count stays', () => {
    const next = entryAfterPull({ ...behind3, pulling: true }, { status: 'conflict', files: ['a.ts'], defaultBranch: 'main' })
    expect(next).toMatchObject({ behind: 3, pulling: false, conflict: { files: ['a.ts'], defaultBranch: 'main' } })
  })

  it('Given a blocked result, When applied, Then the reason is recorded and the count stays', () => {
    const next = entryAfterPull(behind3, { status: 'blocked', reason: 'dirty', defaultBranch: 'main' })
    expect(next).toMatchObject({ behind: 3, blockedReason: 'dirty' })
  })

  it('Given a Pull error, When applied, Then the message is kept and the count stays', () => {
    const next = entryAfterPullError({ ...behind3, pulling: true }, 'fetch failed')
    expect(next).toMatchObject({ behind: 3, pulling: false, error: 'fetch failed' })
  })
})
