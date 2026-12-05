import { chordMatches, type Chord } from '../palette/actionRegistry'

/** The settings string (`Ctrl+Shift+Space`) as a registry chord. */
export function chordFromSetting(setting: string): Chord {
  return setting.split('+').filter((token) => token !== '')
}

const MODIFIER_KEYS: Record<string, string> = { Control: 'Ctrl', Shift: 'Shift', Alt: 'Alt', Meta: 'Meta' }

/** True when this keyup lets go of a key the chord needs: its main key or any of its modifiers. */
export function keyupEndsChord(event: Pick<KeyboardEvent, 'key' | 'code'>, chord: Chord): boolean {
  const modifiers = chord.slice(0, -1)
  const modifier = MODIFIER_KEYS[event.key]
  if (modifier !== undefined) return modifiers.includes(modifier)
  // A modifier may already be up when the main key is, so the key is tested against the chord's own modifier shape.
  const shaped = {
    key: event.key,
    code: event.code,
    ctrlKey: modifiers.includes('Ctrl'),
    shiftKey: modifiers.includes('Shift'),
    altKey: modifiers.includes('Alt'),
    metaKey: modifiers.includes('Meta')
  } as KeyboardEvent
  return chordMatches(shaped, chord)
}
