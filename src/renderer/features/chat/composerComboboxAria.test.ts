import { describe, expect, it } from 'vitest'
import { composerComboboxAria, type ComposerSuggestionState } from './composerComboboxAria'

const closed: ComposerSuggestionState = {
  slashListOpen: false,
  slashControls: 'slash-1',
  slashActiveDescendant: 'slash-1-a',
  hashExpanded: false,
  hashControls: undefined,
  hashActiveDescendant: undefined
}

describe('composerComboboxAria', () => {
  it('stays a multi-line combobox with aria-expanded false while no suggestion list is open', () => {
    // Mutation: drop the role when closed (it flips back and forth), or leave aria-expanded undefined.
    const aria = composerComboboxAria(closed)
    expect(aria.role).toBe('combobox')
    expect(aria['aria-multiline']).toBe(true)
    expect(aria['aria-expanded']).toBe(false)
    expect(aria['aria-controls']).toBeUndefined()
    expect(aria['aria-activedescendant']).toBeUndefined()
  })

  it('keeps the same role and multiline flag across closed and open, so only aria-expanded flips', () => {
    const open = composerComboboxAria({ ...closed, slashListOpen: true })
    const idle = composerComboboxAria(closed)
    expect([open.role, open['aria-multiline'], open['aria-autocomplete']]).toEqual([idle.role, idle['aria-multiline'], idle['aria-autocomplete']])
  })

  it('is an expanded combobox over the slash menu while it is open', () => {
    // Mutation: point at the hash picker, or drop the active descendant.
    const aria = composerComboboxAria({ ...closed, slashListOpen: true })
    expect(aria).toEqual({ role: 'combobox', 'aria-multiline': true, 'aria-autocomplete': 'list', 'aria-expanded': true, 'aria-controls': 'slash-1', 'aria-activedescendant': 'slash-1-a' })
  })

  it('is an expanded combobox over the # picker while it is open', () => {
    const aria = composerComboboxAria({ ...closed, hashExpanded: true, hashControls: 'hash-1', hashActiveDescendant: 'hash-1-b' })
    expect(aria).toEqual({ role: 'combobox', 'aria-multiline': true, 'aria-autocomplete': 'list', 'aria-expanded': true, 'aria-controls': 'hash-1', 'aria-activedescendant': 'hash-1-b' })
  })

  it('prefers the slash menu when both lists claim to be open', () => {
    const aria = composerComboboxAria({ ...closed, slashListOpen: true, hashExpanded: true, hashControls: 'hash-1' })
    expect(aria['aria-controls']).toBe('slash-1')
  })
})
