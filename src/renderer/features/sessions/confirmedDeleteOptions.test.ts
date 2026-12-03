import { describe, expect, it } from 'vitest'
import { confirmedDeleteOptions, deleteConfirmDisabled } from './confirmedDeleteOptions'

describe('confirmedDeleteOptions', () => {
  it('sends only the counts the dialog showed, dropping any extra fields of the check', () => {
    const shown = { uncommittedFiles: 3, unpushedCommits: 1, hasUpstream: true }
    expect(confirmedDeleteOptions(shown)).toEqual({ confirmed: true, confirmedCounts: { uncommittedFiles: 3, unpushedCommits: 1 } })
  })
})

describe('deleteConfirmDisabled', () => {
  const counts = { uncommittedFiles: 0, unpushedCommits: 0 }

  it('stays inert while the check has no result, as when it failed', () => {
    expect(deleteConfirmDisabled(null, false, false)).toBe(true)
  })

  it('stays inert while the check is loading or refreshing', () => {
    expect(deleteConfirmDisabled(counts, true, false)).toBe(true)
    expect(deleteConfirmDisabled(counts, false, true)).toBe(true)
  })

  it('opens once counts are shown, even when they are zero', () => {
    expect(deleteConfirmDisabled(counts, false, false)).toBe(false)
  })
})
