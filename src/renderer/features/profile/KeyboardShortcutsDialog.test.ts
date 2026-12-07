import { describe, expect, it, vi } from 'vitest'

vi.mock('@/state', () => ({ useSettingsStore: vi.fn() }))
import { buildShortcutGroups } from './KeyboardShortcutsDialog'

const dictateRow = (voiceKey: string | null) =>
  buildShortcutGroups(voiceKey)
    .flatMap((group) => group.rows)
    .find((row) => row.action.startsWith('Dictate'))

describe('keyboard shortcuts dictate row (#2500)', () => {
  it('shows_the_configured_push_to_talk_chord', () => {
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
})
