// Turns one keydown in the push-to-talk field into a chord string (`Ctrl+Shift+Space`: modifiers in the order
// Ctrl, Alt, Shift, Meta, then a `KeyboardEvent.code` name) or the reason it cannot be the key (#2500, FR-009).
import type { PaletteAction } from '@/features/palette/actionRegistry'

export interface ChordKeyEvent {
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
  isComposing?: boolean
}

export type CaptureResult = { kind: 'ignore' } | { kind: 'refused'; message: string } | { kind: 'accepted'; chord: string }

const MODIFIER_CODE = /^(?:Control|Alt|Shift|Meta|OS)(?:Left|Right)$|^(?:AltGraph|CapsLock)$/
const PRINTABLE_CODE = /^(?:Key[A-Z]|Digit\d|Numpad\d|Space|Backquote|Minus|Equal|Bracket(?:Left|Right)|Backslash|IntlBackslash|Semicolon|Quote|Comma|Period|Slash)$/
const LETTER_OR_DIGIT = /^(?:Key[A-Z]|Digit\d)$/
const PUNCTUATION_TOKEN: Record<string, string> = { Comma: ',', Backslash: '\\' }

/** The registry's display token for a `KeyboardEvent.code` name (`KeyD` is `D`, `Digit0` is `0`). */
export function chordKeyToken(code: string): string {
  const letter = /^Key([A-Z])$/.exec(code)?.[1]
  if (letter) return letter
  const digit = /^Digit(\d)$/.exec(code)?.[1]
  if (digit) return digit
  return PUNCTUATION_TOKEN[code] ?? code
}

/** The registered action that already owns this chord (primary or alias), compared as a modifier set plus a final key. */
export function findChordClash(chord: string, actions: readonly PaletteAction[]): PaletteAction | undefined {
  const tokens = chord.split('+').map((part, index, all) => (index === all.length - 1 ? chordKeyToken(part) : part))
  const owns = (owned: readonly string[] | undefined) => owned !== undefined && owned.length === tokens.length && owned.every((token) => tokens.some((other) => other.toLowerCase() === token.toLowerCase()))
  return actions.find((action) => owns(action.chord) || owns(action.aliasChord))
}

/** Decides what one keydown means for the field. Plain Tab (and Shift+Tab) is `ignore` so the keyboard can always leave it. */
export function captureChord(event: ChordKeyEvent, actions: readonly PaletteAction[]): CaptureResult {
  const { code, ctrlKey, altKey, shiftKey, metaKey } = event
  if (event.isComposing || code === '' || code === 'Unidentified' || MODIFIER_CODE.test(code)) return { kind: 'ignore' }
  if (code === 'Tab' && !ctrlKey && !altKey && !metaKey) return { kind: 'ignore' }
  if (code === 'Tab') return { kind: 'refused', message: 'Ctrl, Alt or Meta with Tab switches focus or windows, so it cannot be the push-to-talk key.' }
  if (code === 'Escape') return { kind: 'refused', message: 'Escape cancels dictation, so it cannot be the push-to-talk key.' }
  if (code === 'Enter' || code === 'NumpadEnter') return { kind: 'refused', message: 'Enter sends the message, so it cannot be the push-to-talk key.' }
  if (!ctrlKey && !altKey && !metaKey && (!shiftKey || PRINTABLE_CODE.test(code))) {
    return {
      kind: 'refused',
      message: LETTER_OR_DIGIT.test(code) ? 'A single letter would type into the message. Hold Ctrl, Alt or Meta with it.' : 'Hold Ctrl, Alt or Meta with the key so it still types normally on its own.'
    }
  }
  const chord = [ctrlKey && 'Ctrl', altKey && 'Alt', shiftKey && 'Shift', metaKey && 'Meta', code].filter(Boolean).join('+')
  const clash = findChordClash(chord, actions)
  if (clash) return { kind: 'refused', message: `${chord} is already used by "${clash.label}". Pick another shortcut.` }
  return { kind: 'accepted', chord }
}
