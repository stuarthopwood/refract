// The repo has no DOM, so the field and the document are plain stand-ins with the few members the actions touch.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn() } }))
vi.mock('@/state', () => ({ notify: vi.fn() }))

import { blurredIntoTextFieldMenu, runTextFieldMenuAction } from './textFieldActions'
import type { TextField } from './textFieldActions'

const writeText = vi.fn()
const add = vi.fn()
const execCommand = vi.fn()

function field(value: string, extra: Partial<Record<string, unknown>> = {}): TextField {
  const self = { value, selectionStart: 0, selectionEnd: value.length, isConnected: true, type: 'text', setSelectionRange: vi.fn(), ...extra }
  vi.stubGlobal('document', { activeElement: self, execCommand })
  return self as unknown as TextField
}

beforeEach(() => {
  writeText.mockResolvedValue({ ok: true })
  add.mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { language: 'en-GB' })
  vi.stubGlobal('window', { refract: { clipboard: { writeText }, spellcheck: { add } } })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('runTextFieldMenuAction spelling replacement', () => {
  test('Given the word still sits at its range, Then it is selected and replaced', async () => {
    const target = field('hello wrold')

    await runTextFieldMenuAction(target, { replace: 'world', word: 'wrold', start: 6, end: 11 }, '')

    expect(target.setSelectionRange).toHaveBeenCalledWith(6, 11)
    expect(execCommand).toHaveBeenCalledWith('insertText', false, 'world')
  })

  test('Given the text moved after the menu opened, Then the replacement is dropped', async () => {
    const target = field('oh hello wrold')

    await runTextFieldMenuAction(target, { replace: 'world', word: 'wrold', start: 6, end: 11 }, '')

    expect(execCommand).not.toHaveBeenCalled()
    expect(target.setSelectionRange).not.toHaveBeenCalled()
  })

  test('Given the field lost focus, Then the replacement is dropped', async () => {
    const target = field('hello wrold')
    vi.stubGlobal('document', { activeElement: null, execCommand })

    await runTextFieldMenuAction(target, { replace: 'world', word: 'wrold', start: 6, end: 11 }, '')

    expect(execCommand).not.toHaveBeenCalled()
  })
})

describe('runTextFieldMenuAction addWord', () => {
  test('Given an addWord pick, Then the word goes to the dictionary in the app language and the field is untouched', async () => {
    const target = field('hello wrold')

    await runTextFieldMenuAction(target, { addWord: 'wrold' }, '')

    expect(add).toHaveBeenCalledWith('wrold', 'en-GB')
    expect(execCommand).not.toHaveBeenCalled()
  })

  test('Given the dictionary call rejects, Then the pick still resolves', async () => {
    add.mockRejectedValue(new Error('down'))

    await expect(runTextFieldMenuAction(field('wrold'), { addWord: 'wrold' }, '')).resolves.toBeUndefined()
  })
})

describe('runTextFieldMenuAction secrets', () => {
  test.each(['cut', 'copy'] as const)('Given a password field, Then %s never writes the clipboard or deletes', async (action) => {
    const target = field('hunter2', { type: 'password' })

    await runTextFieldMenuAction(target, action, 'hunter2')

    expect(writeText).not.toHaveBeenCalled()
    expect(execCommand).not.toHaveBeenCalled()
  })

  test('Given a text field, Then copy writes the captured text', async () => {
    await runTextFieldMenuAction(field('abc'), 'copy', 'abc')

    expect(writeText).toHaveBeenCalledWith('abc')
  })
})

describe('blurredIntoTextFieldMenu', () => {
  const closest = vi.fn()

  test('Given focus moved into the text-field menu, Then the blur is reported as menu-bound', () => {
    closest.mockReturnValue({})

    expect(blurredIntoTextFieldMenu({ relatedTarget: { closest } })).toBe(true)
    expect(closest).toHaveBeenCalledWith('[role="menu"][aria-label="Text editing"]')
  })

  test('Given focus moved elsewhere or nowhere, Then the blur is not menu-bound', () => {
    closest.mockReturnValue(null)

    expect(blurredIntoTextFieldMenu({ relatedTarget: { closest } })).toBe(false)
    expect(blurredIntoTextFieldMenu({ relatedTarget: null })).toBe(false)
  })
})
