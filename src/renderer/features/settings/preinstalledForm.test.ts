// The inline command form's pure handlers (#2049, FR-315, FR-316): counter, Save payload and key handling.
import { describe, expect, it } from 'vitest'
import { canSubmit, formKeyAction, promptCounterText, PROMPT_LIMIT, toInput } from './preinstalledForm'

const key = (over: Partial<Parameters<typeof formKeyAction>[0]>) => formKeyAction({ key: 'Enter', ctrlKey: false, metaKey: false, shiftKey: false, target: 'input', ...over })

describe('promptCounterText', () => {
  it('counts code points, so an emoji is one character', () => {
    expect(promptCounterText('a😀b')).toBe(`3 of ${PROMPT_LIMIT} characters`)
  })

  it('says how many characters are too many past the limit', () => {
    expect(promptCounterText('x'.repeat(PROMPT_LIMIT + 5))).toBe(`${PROMPT_LIMIT + 5} of ${PROMPT_LIMIT} characters, 5 too many`)
  })
})

describe('canSubmit and toInput', () => {
  it('needs a name and a prompt but not a description', () => {
    expect(canSubmit({ name: 'a', description: '', prompt: 'p' })).toBe(true)
    expect(canSubmit({ name: ' ', description: '', prompt: 'p' })).toBe(false)
    expect(canSubmit({ name: 'a', description: 'd', prompt: '  ' })).toBe(false)
  })

  it('trims the name and description and keeps the prompt as written', () => {
    expect(toInput({ name: ' a ', description: ' d ', prompt: ' p\n' })).toEqual({ name: 'a', description: 'd', prompt: ' p\n' })
  })
})

describe('formKeyAction', () => {
  it('cancels on Escape from any field', () => {
    expect(key({ key: 'Escape' })).toBe('cancel')
    expect(key({ key: 'Escape', target: 'textarea' })).toBe('cancel')
  })

  it('submits on Enter in a single-line field', () => {
    expect(key({})).toBe('submit')
  })

  it('leaves Enter in the prompt as a newline, and submits on Ctrl or Cmd with Enter', () => {
    expect(key({ target: 'textarea' })).toBeNull()
    expect(key({ target: 'textarea', ctrlKey: true })).toBe('submit')
    expect(key({ target: 'textarea', metaKey: true })).toBe('submit')
  })

  it('ignores other keys and Shift with Enter', () => {
    expect(key({ key: 'a' })).toBeNull()
    expect(key({ shiftKey: true })).toBeNull()
  })
})
