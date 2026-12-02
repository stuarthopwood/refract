import { describe, expect, it } from 'vitest'
import { isRestoreChord } from './composerKeys'

const chord = { key: 'z', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }

describe('isRestoreChord (#71)', () => {
  it('matches Ctrl+Z and Cmd+Z in an empty composer, either case', () => {
    expect(isRestoreChord(chord, '')).toBe(true)
    expect(isRestoreChord({ ...chord, ctrlKey: false, metaKey: true }, '')).toBe(true)
    expect(isRestoreChord({ ...chord, key: 'Z' }, '')).toBe(true)
  })

  it('falls through to the browser undo with Shift (redo)', () => {
    // Mutation: drop the shiftKey guard, so Ctrl+Shift+Z restores a draft.
    expect(isRestoreChord({ ...chord, shiftKey: true }, '')).toBe(false)
  })

  it('falls through with Alt held', () => {
    expect(isRestoreChord({ ...chord, altKey: true }, '')).toBe(false)
  })

  it('falls through while the box holds text, so ordinary undo keeps working', () => {
    // Mutation: ignore `text`, so Ctrl+Z mid-draft replaces what is being typed.
    expect(isRestoreChord(chord, 'hello')).toBe(false)
  })

  it('needs Ctrl or Cmd and the Z key', () => {
    expect(isRestoreChord({ ...chord, ctrlKey: false }, '')).toBe(false)
    expect(isRestoreChord({ ...chord, key: 'y' }, '')).toBe(false)
  })
})
