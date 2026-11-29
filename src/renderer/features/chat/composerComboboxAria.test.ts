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
  it('is a plain textbox with no combobox wiring while no suggestion list is open', () => {
    // Mutation: keep role="combobox" (or aria-expanded=false) on the idle composer.
    const aria = composerComboboxAria(closed)
    expect(aria.role).toBeUndefined()
    expect(aria['aria-expanded']).toBeUndefined()
    expect(aria['aria-controls']).toBeUndefined()
    expect(aria['aria-activedescendant']).toBeUndefined()
    expect(aria['aria-autocomplete']).toBeUndefined()
  })

  it('is an expanded combobox over the slash menu while it is open', () => {
    // Mutation: point at the hash picker, or drop the active descendant.
    const aria = composerComboboxAria({ ...closed, slashListOpen: true })
    expect(aria).toEqual({ role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': true, 'aria-controls': 'slash-1', 'aria-activedescendant': 'slash-1-a' })
  })

  it('is an expanded combobox over the # picker while it is open', () => {
    const aria = composerComboboxAria({ ...closed, hashExpanded: true, hashControls: 'hash-1', hashActiveDescendant: 'hash-1-b' })
    expect(aria).toEqual({ role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': true, 'aria-controls': 'hash-1', 'aria-activedescendant': 'hash-1-b' })
  })

  it('prefers the slash menu when both lists claim to be open', () => {
    const aria = composerComboboxAria({ ...closed, slashListOpen: true, hashExpanded: true, hashControls: 'hash-1' })
    expect(aria['aria-controls']).toBe('slash-1')
  })
})
