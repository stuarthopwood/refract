import type { TextField } from './textFieldActions'

export interface SpellTarget {
  word: string
  start: number
  end: number
}

// Digits extend the grown word so "abc123" is rejected whole instead of spell-checking "abc".
const GROW_CHAR = /[\p{L}\p{M}\p{N}'’]/u
const MIN_SPELL_CHARS = 2
const MAX_SPELL_CHARS = 64

/**
 * The word a text field's menu should spell-check: the selection when it is one word, else the
 * word around the caret. Null when the field opted out of spell check, is not editable, holds a
 * secret, has no selection API (number, email), or the word is too short, too long or not a word.
 */
export function spellTargetOf(field: TextField): SpellTarget | null {
  if (field.readOnly || field.disabled || !field.spellcheck) return null
  if (field.type === 'password') return null
  let start = field.selectionStart
  let end = field.selectionEnd
  if (start === null || end === null) return null
  const { value } = field
  if (start === end) {
    while (start > 0 && GROW_CHAR.test(value.charAt(start - 1))) start--
    while (end < value.length && GROW_CHAR.test(value.charAt(end))) end++
  }
  const word = value.slice(start, end).replace(/^['’]+|['’]+$/g, '')
  if (word.length < MIN_SPELL_CHARS || word.length > MAX_SPELL_CHARS || /[^\p{L}\p{M}'’]/u.test(word)) return null
  const wordStart = value.indexOf(word, start)
  return { word, start: wordStart, end: wordStart + word.length }
}
