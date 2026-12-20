import { describe, expect, it, vi } from 'vitest'

vi.mock('@/state', () => ({ useSettingsStore: vi.fn() }))
import { buildShortcutGroups } from './KeyboardShortcutsDialog'

const dictateRow = (voiceKey: string | null, style: 'click' | 'hold' = 'click') =>
  buildShortcutGroups(voiceKey, style)
    .flatMap((group) => group.rows)
    .find((row) => row.action.startsWith('Dictate'))

describe('keyboard shortcuts dictate row', () => {
  it('shows_the_configured_dictation_chord', () => {
    expect(dictateRow('Ctrl+Shift+Space')?.chords).toEqual([['Ctrl', 'Shift', 'Space']])
  })

  it('shows_key_codes_as_people_read_them', () => {
    expect(dictateRow('Ctrl+Alt+KeyD')?.chords).toEqual([['Ctrl', 'Alt', 'D']])
  })

  it('follows_a_changed_chord', () => {
    expect(dictateRow('F9')?.chords).toEqual([['F9']])
  })

  it('is_absent_while_voice_input_is_off', () => {
    expect(dictateRow(null)).toBeUndefined()
  })

  it('says_press_to_start_and_stop_in_click_style', () => {
    expect(dictateRow('F9', 'click')?.action).toBe('Dictate (press to start and stop)')
  })

  it('says_hold_to_talk_in_hold_style', () => {
    expect(dictateRow('F9', 'hold')?.action).toBe('Dictate (hold to talk)')
  })
})
