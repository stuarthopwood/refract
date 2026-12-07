import { describe, expect, it } from 'vitest'
import { restrictedFolderOf } from './restrictedFolder'

describe('restrictedFolderOf', () => {
  it('returns the folder from the Reason line among other detail lines', () => {
    expect(restrictedFolderOf(['Path: C:\\work\\secrets\\key.txt', 'Reason: Restricted folder: C:\\work\\secrets'])).toBe('C:\\work\\secrets')
  })

  it('is null when no line carries the restricted-folder reason', () => {
    expect(restrictedFolderOf(['Path: a.txt', 'Reason: Outside the project'])).toBeNull()
    expect(restrictedFolderOf([])).toBeNull()
  })

  it('does not match the phrase inside a command line', () => {
    expect(restrictedFolderOf(['Command: echo Reason: Restricted folder: x'])).toBeNull()
  })
})
