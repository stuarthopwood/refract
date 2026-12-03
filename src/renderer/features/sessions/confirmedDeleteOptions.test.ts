import { describe, expect, it } from 'vitest'
import { confirmedDeleteOptions } from './confirmedDeleteOptions'

describe('confirmedDeleteOptions', () => {
  it('sends only the counts the dialog showed, dropping any extra fields of the check', () => {
    const shown = { uncommittedFiles: 3, unpushedCommits: 1, hasUpstream: true }
    expect(confirmedDeleteOptions(shown)).toEqual({ confirmed: true, confirmedCounts: { uncommittedFiles: 3, unpushedCommits: 1 } })
  })

  it('sends no counts when nothing was shown, leaving the backend to hold the last confirmed ones', () => {
    expect(confirmedDeleteOptions(null)).toEqual({ confirmed: true })
  })
})
