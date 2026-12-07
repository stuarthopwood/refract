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
  if (holdsSecret(field)) return null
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

// A field that opts out of autofill and is named like a credential holds a secret even when its type is `text` (a revealed password, an API key).
const SECRET_NAME = /pass(word|phrase)?|secret|token|api[-_]?key|(^|[^a-z])(pin|otp)([^a-z]|$)/i

/** True for a field whose content must not leave the page, so no word of it goes to the spell checker. */
function holdsSecret(field: TextField): boolean {
  if (field.type === 'password' || field.dataset?.secret !== undefined) return true
  return field.autocomplete === 'off' && SECRET_NAME.test(`${field.name ?? ''} ${field.id ?? ''}`)
}

export interface SpellingResult extends SpellTarget {
  misspelt: boolean
  suggestions: string[]
}

export type SpellSuggest = (word: string) => Promise<{ ok: true; value: { misspelt: boolean; suggestions: string[] } } | { ok: false }>

/**
 * Asks the spell checker about the field's word. Returns null when the field has no word to check, else a cancel function; a cancelled
 * lookup never reports, so a late answer cannot land on a menu opened for another field. `onResult` gets null when the check fails.
 */
export function lookupSpelling(field: TextField, suggest: SpellSuggest, onResult: (result: SpellingResult | null) => void): (() => void) | null {
  const target = spellTargetOf(field)
  if (!target) return null
  let current = true
  suggest(target.word)
    .then((result) => {
      if (current) onResult(result.ok ? { ...target, ...result.value } : null)
    })
    .catch(() => {
      if (current) onResult(null)
    })
  return () => {
    current = false
  }
}
