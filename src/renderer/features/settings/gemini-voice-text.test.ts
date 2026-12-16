import { describe, expect, it } from 'vitest'
import { geminiErrorText } from './gemini-voice-text'

describe('geminiErrorText', () => {
  it.each([
    ['gemini_custom_voice_unavailable', 'Custom voices need a paid Gemini API tier (Tier 1 or higher for text to speech).'],
    ['gemini_sidecar_outdated', 'The voice component is out of date. Reinstall Refract.'],
    ['gemini_missing_key', 'Add a Gemini API key in Settings.']
  ] as const)('%s_reads_as_the_contract_sentence_not_the_backend_message', (code, text) => {
    expect(geminiErrorText({ code, message: 'raw backend detail' })).toBe(text)
  })

  it('an_unknown_voice_id_shows_the_backend_message_that_names_it', () => {
    expect(geminiErrorText({ code: 'invalid-argument', message: 'Google has no voice with this ID.' })).toBe('Google has no voice with this ID.')
  })
})
