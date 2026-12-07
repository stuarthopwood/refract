import { chordText, type Chord } from '../palette/actionRegistry'

// One chord per rail toggle, shared with its palette action, so the tooltip, `aria-keyshortcuts` and the real key binding cannot drift apart.
export const CHAT_TOGGLE_CHORD: Chord = ['Ctrl', 'Shift', 'H']
export const RIGHT_PANE_TOGGLE_CHORD: Chord = ['Ctrl', 'Shift', 'B']

function railShortcut(chord: Chord): { text: string; aria: string } {
  return { text: chordText(chord), aria: chordText(chord.map((key) => (key === 'Ctrl' ? 'Control' : key))) }
}

export const CHAT_TOGGLE_SHORTCUT = railShortcut(CHAT_TOGGLE_CHORD)
export const RIGHT_PANE_TOGGLE_SHORTCUT = railShortcut(RIGHT_PANE_TOGGLE_CHORD)
