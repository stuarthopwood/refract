import type { Chord } from '../palette/actionRegistry'
import { chordKeyToken } from '../settings/chordCapture'

/** The settings string (`Ctrl+Alt+KeyD`) as modifier tokens plus a final `KeyboardEvent.code` name. */
export function chordFromSetting(setting: string): Chord {
  return setting.split('+').filter((token) => token !== '')
}

/** The same chord as people read it (`Ctrl+Alt+D`), for the tooltip and the key-shortcut attribute. */
export function chordDisplay(setting: string): string[] {
  return chordFromSetting(setting).map((token, index, all) => (index === all.length - 1 ? chordKeyToken(token) : token))
}

const MODIFIER_KEYS: Record<string, string> = { Control: 'Ctrl', Shift: 'Shift', Alt: 'Alt', Meta: 'Meta' }

/** True when the keydown is exactly this chord: the same modifiers held and the physical key the final token names. */
export function codeChordMatches(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>, chord: Chord): boolean {
  const code = chord[chord.length - 1]
  if (code === undefined || event.code !== code) return false
  const modifiers = chord.slice(0, -1)
  return event.ctrlKey === modifiers.includes('Ctrl') && event.shiftKey === modifiers.includes('Shift') && event.altKey === modifiers.includes('Alt') && event.metaKey === modifiers.includes('Meta')
}

/** True when this keyup lets go of a key the chord needs: its main key or any of its modifiers. */
export function keyupEndsChord(event: Pick<KeyboardEvent, 'key' | 'code'>, chord: Chord): boolean {
  const modifier = MODIFIER_KEYS[event.key]
  // A modifier may already be up when the main key is, so the main key is tested by its code alone.
  if (modifier !== undefined) return chord.slice(0, -1).includes(modifier)
  return event.code === chord[chord.length - 1]
}
