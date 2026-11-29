// The repo has no DOM, so the fields are plain objects with the few properties `spellTargetOf` reads.
import { describe, expect, test } from 'vitest'
import { spellTargetOf } from './fieldSpelling'
import type { TextField } from './textFieldActions'

function field(value: string, caret: number, extra: Partial<Record<string, unknown>> = {}, end = caret): TextField {
  return { value, selectionStart: caret, selectionEnd: end, readOnly: false, disabled: false, spellcheck: true, type: 'textarea', ...extra } as unknown as TextField
}

describe('spellTargetOf', () => {
  test('Given the caret inside a word, Then the whole word is the target', () => {
    expect(spellTargetOf(field('hello wrold again', 9))).toEqual({ word: 'wrold', start: 6, end: 11 })
  })

  test('Given a one-word selection, Then the selection is the target', () => {
    expect(spellTargetOf(field('hello wrold', 6, {}, 11))).toEqual({ word: 'wrold', start: 6, end: 11 })
  })

  test('Given a selection across two words, Then there is no target', () => {
    expect(spellTargetOf(field('hello wrold', 0, {}, 11))).toBeNull()
  })

  test.each([
    ['spell check off', { spellcheck: false }],
    ['read-only', { readOnly: true }],
    ['disabled', { disabled: true }],
    ['a password field', { type: 'password' }],
    ['no selection API', { selectionStart: null, selectionEnd: null }]
  ])('Given %s, Then there is no target', (_name, extra) => {
    expect(spellTargetOf(field('wrold', 2, extra))).toBeNull()
  })

  test.each([
    ['a one-letter word', 'a', 1],
    ['a word with digits', 'abc123', 3],
    ['a word over the length cap', 'x'.repeat(65), 3]
  ])('Given %s, Then there is no target', (_name, value, caret) => {
    expect(spellTargetOf(field(value, caret))).toBeNull()
  })

  test('Given a quoted word, Then the quotes are not part of the target', () => {
    expect(spellTargetOf(field("'wrold'", 3))).toEqual({ word: 'wrold', start: 1, end: 6 })
  })
})
