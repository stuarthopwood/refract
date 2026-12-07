import { describe, expect, it, vi } from 'vitest'
import { focusAfterAnswer, SAVE_FOCUS_ATTRIBUTE } from './focus-after-answer'

function rootWith(found: Record<string, { focus: () => void }>) {
  return { querySelector: (selector: string) => Object.entries(found).find(([key]) => selector.includes(key))?.[1] ?? null }
}

describe('focusAfterAnswer', () => {
  it('focuses the editor when it is mounted', () => {
    const editor = { focus: vi.fn() }
    const save = { focus: vi.fn() }
    focusAfterAnswer(rootWith({ textbox: editor, [SAVE_FOCUS_ATTRIBUTE]: save }))
    expect(editor.focus).toHaveBeenCalledOnce()
    expect(save.focus).not.toHaveBeenCalled()
  })

  it('falls back to the Save button when no editor is mounted', () => {
    const save = { focus: vi.fn() }
    focusAfterAnswer(rootWith({ [SAVE_FOCUS_ATTRIBUTE]: save }))
    expect(save.focus).toHaveBeenCalledOnce()
  })

  it('does nothing without a root or a target', () => {
    expect(() => focusAfterAnswer(null)).not.toThrow()
    expect(() => focusAfterAnswer(rootWith({}))).not.toThrow()
  })
})
