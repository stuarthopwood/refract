import { describe, expect, it } from 'vitest'
import { withFolder } from './FolderListEditor'

describe('withFolder', () => {
  it('appends a new folder trimmed', () => {
    expect(withFolder(['/a'], '  /b ')).toEqual(['/a', '/b'])
  })

  it('returns the very same list for a duplicate or blank entry, so no save is made', () => {
    const folders = ['/a']
    expect(withFolder(folders, '/a')).toBe(folders)
    expect(withFolder(folders, '   ')).toBe(folders)
  })
})
