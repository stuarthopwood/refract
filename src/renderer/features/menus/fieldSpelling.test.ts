// The repo has no DOM, so the fields are plain objects with the few properties `spellTargetOf` reads.
import { describe, expect, test, vi } from 'vitest'
import { lookupSpelling, spellTargetOf } from './fieldSpelling'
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

  test('Given accented and non-Latin words, Then the whole word is the target', () => {
    expect(spellTargetOf(field('un café noir', 6))).toEqual({ word: 'café', start: 3, end: 7 })
    expect(spellTargetOf(field('привет мир', 2))).toEqual({ word: 'привет', start: 0, end: 6 })
  })

  test.each([
    ['the start of a word', 6],
    ['the end of a word', 11]
  ])('Given the caret at %s, Then that word is the target', (_name, caret) => {
    expect(spellTargetOf(field('hello wrold again', caret))).toEqual({ word: 'wrold', start: 6, end: 11 })
  })

  test('Given a repeated word with the caret in the second, Then the target is the second', () => {
    expect(spellTargetOf(field('teh cat teh dog', 10))).toEqual({ word: 'teh', start: 8, end: 11 })
  })

  test.each([
    ['one apostrophe', "'"],
    ['curly apostrophes', '’’']
  ])('Given only %s, Then there is no target', (_name, value) => {
    expect(spellTargetOf(field(value, 1))).toBeNull()
  })

  test('Given a backward one-word selection, Then it is still the target', () => {
    // The DOM always orders start before end; direction is a separate property.
    expect(spellTargetOf(field('hello wrold', 6, { selectionDirection: 'backward' }, 11))).toEqual({ word: 'wrold', start: 6, end: 11 })
  })

  test.each([
    ['a data-secret field', { dataset: { secret: '' } }],
    ['an autocomplete-off field named like a token', { autocomplete: 'off', name: 'api_token' }],
    ['an autocomplete-off field with a password id', { autocomplete: 'off', id: 'new-password' }]
  ])('Given %s, Then there is no target', (_name, extra) => {
    expect(spellTargetOf(field('wrold', 2, extra))).toBeNull()
  })

  test('Given an autocomplete-off field with an ordinary name, Then it is still checked', () => {
    expect(spellTargetOf(field('wrold', 2, { autocomplete: 'off', name: 'title' }))).toEqual({ word: 'wrold', start: 0, end: 5 })
  })
})

describe('lookupSpelling', () => {
  const ok = { ok: true as const, value: { misspelt: true, suggestions: ['world'] } }

  test('Given a checkable word, Then the answer is reported with its position', async () => {
    const onResult = vi.fn()
    const suggest = vi.fn().mockResolvedValue(ok)

    expect(lookupSpelling(field('hello wrold', 8), suggest, onResult)).toBeTypeOf('function')
    await Promise.resolve()

    expect(suggest).toHaveBeenCalledWith('wrold')
    expect(onResult).toHaveBeenCalledWith({ word: 'wrold', start: 6, end: 11, misspelt: true, suggestions: ['world'] })
  })

  test('Given a field with no word to check, Then nothing is asked and there is nothing to cancel', () => {
    const suggest = vi.fn()

    expect(lookupSpelling(field('wrold', 2, { spellcheck: false }), suggest, vi.fn())).toBeNull()
    expect(suggest).not.toHaveBeenCalled()
  })

  test('Given the lookup was cancelled before the answer, Then the stale answer is ignored', async () => {
    const onResult = vi.fn()
    let answer: (value: typeof ok) => void = () => undefined
    const promise = new Promise<typeof ok>((resolve) => (answer = resolve)) // the project's lib predates Promise.withResolvers
    const cancel = lookupSpelling(field('wrold', 2), () => promise, onResult)

    cancel?.()
    answer(ok)
    await promise // the lookup subscribed first, so its handler has run by the time this resumes

    expect(onResult).not.toHaveBeenCalled()
  })

  test.each([
    ['an error result', () => Promise.resolve({ ok: false as const })],
    ['a rejection', () => Promise.reject(new Error('down'))]
  ])('Given %s, Then the caller hears null', async (_name, suggest) => {
    const onResult = vi.fn()

    lookupSpelling(field('wrold', 2), suggest, onResult)

    await vi.waitFor(() => expect(onResult).toHaveBeenCalledWith(null))
  })
})
