// The renderer's default Settings must leave every Gemini choice unset: a stored provider or model would stop an unset mode
// following the key (FR-004), and a shipped persona would override the built-in one (FR-011).
import { describe, expect, it, vi } from 'vitest'

vi.mock('./notify', () => ({ notify: vi.fn() }))

import { DEFAULT_SETTINGS } from './settings-store'

const GEMINI_KEYS = [
  'voiceLiveProvider',
  'voiceDictationProvider',
  'voiceRepliesProvider',
  'voiceLiveModel',
  'voiceDictationModel',
  'voiceRepliesModel'
] as const

describe('Default Gemini voice settings (#2931, FR-011, US5/AC2)', () => {
  it.each(GEMINI_KEYS)('%s_is_not_set_so_the_mode_follows_the_key_and_the_flagship', (key) => {
    expect(DEFAULT_SETTINGS[key]).toBeUndefined()
  })

  it('ships_no_persona_key_at_all_so_the_built_in_persona_applies', () => {
    expect(Object.hasOwn(DEFAULT_SETTINGS, 'voicePersona')).toBe(false)
  })

  it('does_not_pin_the_thinking_level_above_minimal', () => {
    expect(DEFAULT_SETTINGS.voiceLiveThinkingLevel ?? 'minimal').toBe('minimal')
  })
})
