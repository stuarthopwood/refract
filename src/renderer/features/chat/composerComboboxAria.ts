// The composer is a combobox only while a suggestion list (slash menu or `#` picker) is open: otherwise it is a plain multi-line
// textbox, so a screen reader does not announce a popup that does not exist (#71).
export interface ComposerSuggestionState {
  slashListOpen: boolean
  slashControls: string
  slashActiveDescendant: string | undefined
  hashExpanded: boolean
  hashControls: string | undefined
  hashActiveDescendant: string | undefined
}

export interface ComposerComboboxAria {
  role: 'combobox' | undefined
  'aria-autocomplete': 'list' | undefined
  'aria-expanded': true | undefined
  'aria-controls': string | undefined
  'aria-activedescendant': string | undefined
}

export function composerComboboxAria(state: ComposerSuggestionState): ComposerComboboxAria {
  if (state.slashListOpen) {
    return { role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': true, 'aria-controls': state.slashControls, 'aria-activedescendant': state.slashActiveDescendant }
  }
  if (state.hashExpanded) {
    return { role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': true, 'aria-controls': state.hashControls, 'aria-activedescendant': state.hashActiveDescendant }
  }
  return { role: undefined, 'aria-autocomplete': undefined, 'aria-expanded': undefined, 'aria-controls': undefined, 'aria-activedescendant': undefined }
}
