import { describe, expect, it } from 'vitest'
import { isRowContextMenuDisabled } from './rowContextMenu'

describe('isRowContextMenuDisabled (#71)', () => {
  it('stands down while the rename field is open so the text-field menu can open', () => {
    // Mutation: return `deleting` alone, which swallows right-click in the rename input.
    expect(isRowContextMenuDisabled({ deleting: false, renaming: true })).toBe(true)
  })

  it('stands down while the row is being deleted', () => {
    expect(isRowContextMenuDisabled({ deleting: true, renaming: false })).toBe(true)
  })

  it('stays available for an idle row', () => {
    expect(isRowContextMenuDisabled({ deleting: false, renaming: false })).toBe(false)
  })
})
