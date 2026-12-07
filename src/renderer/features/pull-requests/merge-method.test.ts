import { describe, expect, it } from 'vitest'
import { initialMergeMethod, openingMergeMethod } from './merge-method'

describe('initialMergeMethod', () => {
  it('preselects the viewer default when the repository allows it', () => {
    expect(initialMergeMethod(['merge', 'squash', 'rebase'], 'rebase')).toBe('rebase')
  })

  it('should fall back to squash when the default is not allowed and squash is', () => {
    expect(initialMergeMethod(['merge', 'squash'], 'rebase')).toBe('squash')
  })

  it('should fall back to squash, not the first listed method, when there is no viewer default', () => {
    expect(initialMergeMethod(['merge', 'squash'], null)).toBe('squash')
  })

  it('should fall back to the first allowed method when squash is not allowed either', () => {
    expect(initialMergeMethod(['merge', 'rebase'], 'squash')).toBe('merge')
  })

  it('keeps the legacy merge fallback when nothing is allowed', () => {
    expect(initialMergeMethod([], 'squash')).toBe('merge')
  })
})

describe('openingMergeMethod', () => {
  it('should open on the method chosen in the card menu when the repository allows it', () => {
    expect(openingMergeMethod(['merge', 'squash', 'rebase'], 'squash', 'rebase')).toBe('rebase')
  })

  it('should open on the initial method when the card chose none (the stack entry)', () => {
    expect(openingMergeMethod(['merge', 'squash'], null, null)).toBe('squash')
  })

  it('should open on the initial method when the chosen one is not allowed', () => {
    expect(openingMergeMethod(['merge', 'squash'], null, 'rebase')).toBe('squash')
  })
})
