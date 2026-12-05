import { describe, expect, it } from 'vitest'
import { withEntry } from './StringListEditor'

describe('withEntry', () => {
  it('appends a new entry trimmed', () => {
    expect(withEntry(['/a'], '  /b ')).toEqual(['/a', '/b'])
  })

  it('returns the very same list for a duplicate or blank entry, so no save is made', () => {
    const items = ['/a']
    expect(withEntry(items, '/a')).toBe(items)
    expect(withEntry(items, '   ')).toBe(items)
  })
})
