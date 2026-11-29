// The composer is always a multi-line combobox, with `aria-expanded` flipping as the suggestion list (slash menu or `#` picker)
// opens: toggling `role` itself would make some screen readers drop focus context and re-announce the field on every `/` (#71).
export interface ComposerSuggestionState {
  slashListOpen: boolean
  slashControls: string
  slashActiveDescendant: string | undefined
  hashExpanded: boolean
  hashControls: string | undefined
  hashActiveDescendant: string | undefined
}

export interface ComposerComboboxAria {
  role: 'combobox'
  'aria-multiline': true
  'aria-autocomplete': 'list'
  'aria-expanded': boolean
  'aria-controls': string | undefined
  'aria-activedescendant': string | undefined
}

export function composerComboboxAria(state: ComposerSuggestionState): ComposerComboboxAria {
  const base = { role: 'combobox', 'aria-multiline': true, 'aria-autocomplete': 'list' } as const
  if (state.slashListOpen) {
    return { ...base, 'aria-expanded': true, 'aria-controls': state.slashControls, 'aria-activedescendant': state.slashActiveDescendant }
  }
  if (state.hashExpanded) {
    return { ...base, 'aria-expanded': true, 'aria-controls': state.hashControls, 'aria-activedescendant': state.hashActiveDescendant }
  }
  return { ...base, 'aria-expanded': false, 'aria-controls': undefined, 'aria-activedescendant': undefined }
}
