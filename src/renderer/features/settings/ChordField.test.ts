// No jsdom: the keydown handler is exercised directly with plain event objects, and the field is rendered to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { PaletteAction } from '@/features/palette/actionRegistry'
import { ChordField, handleChordKeyDown } from './ChordField'

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: { voicePushToTalkKey: 'Ctrl+Shift+Space' }, setVoicePushToTalkKey: vi.fn() })
}))

const ACTIONS = [{ id: 'new-session', label: 'New session', chord: ['Ctrl', 'N'] }] as unknown as PaletteAction[]

interface FakeKeyEvent {
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
  preventDefault: Mock
  stopPropagation: Mock
}

const keyEvent = (code: string, modifiers: { ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean } = {}): FakeKeyEvent => ({
  code,
  ctrlKey: modifiers.ctrl ?? false,
  altKey: modifiers.alt ?? false,
  shiftKey: modifiers.shift ?? false,
  metaKey: modifiers.meta ?? false,
  preventDefault: vi.fn(),
  stopPropagation: vi.fn()
})

const commit = vi.fn()
const showError = vi.fn()
const press = (event: FakeKeyEvent) => handleChordKeyDown(event, { actions: ACTIONS, commit, showError })

describe('Push-to-talk key field (#2500, FR-009)', () => {
  beforeEach(() => {
    commit.mockReset().mockResolvedValue(true)
    showError.mockReset()
  })

  it('saves_Ctrl_Shift_Space_and_clears_any_earlier_error', async () => {
    const event = keyEvent('Space', { ctrl: true, shift: true })
    await press(event)
    expect(commit).toHaveBeenCalledWith('Ctrl+Shift+Space')
    expect(showError).toHaveBeenLastCalledWith(null)
    expect(event.preventDefault).toHaveBeenCalled()
  })

  it.each([
    ['Escape', keyEvent('Escape'), /Escape/],
    ['Enter', keyEvent('Enter'), /Enter/],
    ['a bare letter', keyEvent('KeyD'), /single letter/],
    ['Shift plus a letter', keyEvent('KeyD', { shift: true }), /single letter/],
    ['Ctrl plus Tab', keyEvent('Tab', { ctrl: true }), /Tab/],
    ['Alt plus Tab', keyEvent('Tab', { alt: true }), /Tab/],
    ['Ctrl plus Shift plus Tab', keyEvent('Tab', { ctrl: true, shift: true }), /Tab/]
  ])('refuses_%s_and_saves_nothing', async (_name, event, message) => {
    await press(event)
    expect(commit).not.toHaveBeenCalled()
    expect(showError.mock.calls[0]![0]).toMatch(message)
  })

  it('refuses_a_chord_a_registered_action_owns_and_names_that_action', async () => {
    await press(keyEvent('KeyN', { ctrl: true }))
    expect(commit).not.toHaveBeenCalled()
    expect(showError.mock.calls[0]![0]).toContain('"New session"')
  })

  it('leaves_Tab_and_lone_modifier_presses_to_the_browser', async () => {
    for (const event of [keyEvent('Tab'), keyEvent('Tab', { shift: true }), keyEvent('ControlLeft', { ctrl: true })]) {
      await press(event)
      expect(event.preventDefault).not.toHaveBeenCalled()
    }
    expect(commit).not.toHaveBeenCalled()
    expect(showError).not.toHaveBeenCalled()
  })

  it('reports_a_failed_save_beside_the_field', async () => {
    commit.mockResolvedValue(false)
    await press(keyEvent('F9', { ctrl: true }))
    expect(showError.mock.calls[0]![0]).toMatch(/Could not save/)
  })

  it('shows_the_saved_chord_in_a_read_only_input', () => {
    const html = renderToStaticMarkup(createElement(ChordField, { id: 'voice-push-to-talk-key' }))
    expect(html).toContain('value="Ctrl+Shift+Space"')
    expect(html).toContain('readOnly')
  })
})
