import { describe, expect, it } from 'vitest'
import type { CustomVoice } from '../../../shared/gemini-voice'
import { MAX_CUSTOM_VOICES, validateCustomVoice } from './customVoiceValidation'

const saved: CustomVoice[] = [{ id: 'voice_abc123', displayName: 'Mum', status: 'checked' }]

describe('validateCustomVoice', () => {
  it('accepts a stored voice ID with a fresh name', () => {
    expect(validateCustomVoice('voice_test000000001', 'Dad', saved)).toBeNull()
  })

  it.each(['', 'voice_', 'Voice_abc', 'voice_a b', 'voice_../x', 'voice_é', `voice_${'a'.repeat(65)}`, 'abc'])('rejects the malformed ID %j under the ID field', (id) => {
    expect(validateCustomVoice(id, 'Dad', [])).toMatchObject({ field: 'id', message: expect.stringContaining('voice_') })
  })

  it('refuses a voicekey_ token with its own text, never the generic one', () => {
    const problem = validateCustomVoice('voicekey_abc', 'Dad', [])
    expect(problem?.field).toBe('id')
    expect(problem?.message).toContain('voicekey_')
    expect(problem?.message).toContain('not accepted')
  })

  it('rejects an empty name and a name over 40 characters, counting characters not bytes', () => {
    expect(validateCustomVoice('voice_a', '', [])).toEqual({ field: 'name', message: 'Enter a display name.' })
    expect(validateCustomVoice('voice_a', 'x'.repeat(41), [])?.field).toBe('name')
    expect(validateCustomVoice('voice_a', 'é'.repeat(40), [])).toBeNull()
    expect(validateCustomVoice('voice_a', 'a\u0007b', [])?.field).toBe('name')
  })

  it('rejects a duplicate ID and a duplicate name ignoring case, each under its own field', () => {
    expect(validateCustomVoice('voice_abc123', 'Dad', saved)?.field).toBe('id')
    expect(validateCustomVoice('voice_other', 'MUM', saved)?.field).toBe('name')
  })

  it('stops at the cap of 20 voices', () => {
    const full = Array.from({ length: MAX_CUSTOM_VOICES }, (_, i): CustomVoice => ({ id: `voice_v${i}`, displayName: `Voice ${i}`, status: 'checked' }))
    expect(validateCustomVoice('voice_new', 'New', full)?.message).toContain('20')
  })

  it('reports the ID problem before the name problem, as the backend does', () => {
    expect(validateCustomVoice('nope', '', [])?.field).toBe('id')
  })
})
