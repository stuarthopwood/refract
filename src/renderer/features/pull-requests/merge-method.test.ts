import { describe, expect, it } from 'vitest'
import { initialMergeMethod } from './merge-method'

describe('initialMergeMethod', () => {
  it('preselects the viewer default when the repository allows it', () => {
    expect(initialMergeMethod(['merge', 'squash', 'rebase'], 'squash')).toBe('squash')
  })

  it('falls back to the first allowed method when the default is not allowed', () => {
    expect(initialMergeMethod(['merge', 'rebase'], 'squash')).toBe('merge')
  })

  it('falls back to the first allowed method when there is no default', () => {
    expect(initialMergeMethod(['squash', 'rebase'], null)).toBe('squash')
  })

  it('keeps the legacy merge fallback when nothing is allowed', () => {
    expect(initialMergeMethod([], 'squash')).toBe('merge')
  })
})
