import { describe, expect, it } from 'vitest'
import { commitDisabledReason } from './commit-disabled-reason'

const ready = { hasSnapshot: true, conflictCount: 0, stagedCount: 1, amending: false, messageEmpty: false }

describe('commitDisabledReason', () => {
  it('Given a staged file and a message, When deciding, Then Commit is allowed', () => {
    expect(commitDisabledReason(ready)).toBeNull()
  })

  it('Given no snapshot, When deciding, Then the status is unavailable', () => {
    expect(commitDisabledReason({ ...ready, hasSnapshot: false })).toBe('Git status unavailable')
  })

  it('Given a conflict, When deciding, Then it must be resolved first', () => {
    expect(commitDisabledReason({ ...ready, conflictCount: 1 })).toBe('Resolve conflicts first')
  })

  it('Given an empty index and no amend, When deciding, Then nothing is staged', () => {
    expect(commitDisabledReason({ ...ready, stagedCount: 0 })).toBe('Nothing staged')
  })

  it('Given an empty index with Amend ticked and a message, When deciding, Then Amend commit is allowed', () => {
    expect(commitDisabledReason({ ...ready, stagedCount: 0, amending: true })).toBeNull()
  })

  it('Given Amend ticked on an empty index and a blank message, When deciding, Then a message is asked for', () => {
    expect(commitDisabledReason({ ...ready, stagedCount: 0, amending: true, messageEmpty: true })).toBe('Write a message')
  })

  it('Given Amend ticked and a conflict, When deciding, Then the conflict still blocks', () => {
    expect(commitDisabledReason({ ...ready, amending: true, conflictCount: 2 })).toBe('Resolve conflicts first')
  })

  it('Given a staged file and a blank message, When deciding, Then a message is asked for', () => {
    expect(commitDisabledReason({ ...ready, messageEmpty: true })).toBe('Write a message')
  })
})
