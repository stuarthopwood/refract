import { describe, expect, it } from 'vitest'
import type { CustomVoice, GeminiVoice } from '../../../shared/gemini-voice'
import { DEFAULT_VOICE, fallbackOptions, mainVoiceOptions, nextFocusAfterRemove, voiceName, voiceStatusText } from './voiceOptions'

const list: GeminiVoice[] = [
  { id: 'Kore', displayName: 'Kore', descriptor: 'Firm', stock: true },
  { id: 'Orus', displayName: 'Orus', descriptor: null, stock: true },
  { id: 'Puck', displayName: 'Puck', descriptor: 'Upbeat', stock: true }
]
const custom: CustomVoice[] = [
  { id: 'voice_aaa', displayName: 'Mum', status: 'checked' },
  { id: 'voice_bbb', displayName: 'Dad', status: 'unavailable' },
  { id: 'voice_ccc', displayName: 'Nan', status: 'notChecked' }
]

describe('mainVoiceOptions', () => {
  it('lists the fetched voices then the saved custom voices marked stock false, and nothing else', () => {
    const options = mainVoiceOptions(list, custom, 'Kore')
    expect(options.map((o) => [o.id, o.stock])).toEqual([
      ['Kore', true], ['Orus', true], ['Puck', true],
      ['voice_aaa', false], ['voice_bbb', false], ['voice_ccc', false]
    ])
  })

  it('shows names, a descriptor only where there is one, and marks a rejected custom voice as no longer available', () => {
    const options = mainVoiceOptions(list, custom, 'Kore')
    const byId = new Map(options.map((o) => [o.id, o]))
    expect(byId.get('Kore')).toMatchObject({ label: 'Kore', description: 'Firm', available: true })
    expect(byId.get('Orus')?.description).toBeUndefined()
    expect(byId.get('voice_aaa')).toMatchObject({ label: 'Mum', available: true })
    expect(byId.get('voice_aaa')?.description).toBeUndefined()
    expect(byId.get('voice_bbb')).toMatchObject({ label: 'Dad (no longer available)', available: false })
  })

  it('keeps a saved voice that the loaded list lacks selected, first, as "<name> (not available)"', () => {
    const options = mainVoiceOptions(list, custom, 'Zephyr')
    expect(options[0]).toEqual({ id: 'Zephyr', name: 'Zephyr', label: 'Zephyr (not available)', stock: true, available: false })
    expect(options).toHaveLength(list.length + custom.length + 1)
  })

  it('does not add an entry for a saved voice that is already listed, stock or custom', () => {
    expect(mainVoiceOptions(list, custom, 'Puck')).toHaveLength(6)
    expect(mainVoiceOptions(list, custom, 'voice_aaa')).toHaveLength(6)
  })

  it('treats an unset voice as Orus', () => {
    expect(mainVoiceOptions(list, [], undefined)).toHaveLength(3)
    expect(mainVoiceOptions([list[0]!], [], undefined)[0]).toMatchObject({ id: DEFAULT_VOICE, label: 'Orus (not available)', available: false })
  })

  it('shows the saved voice by its plain name while the list has not loaded, rather than claiming it is gone', () => {
    expect(mainVoiceOptions(null, [], 'Kore')).toEqual([{ id: 'Kore', name: 'Kore', label: 'Kore', stock: true, available: true }])
  })

  it('still offers saved custom voices while the list has not loaded', () => {
    expect(mainVoiceOptions(null, custom, 'voice_aaa').map((o) => o.id)).toEqual(['voice_aaa', 'voice_bbb', 'voice_ccc'])
  })

  it('marks a saved id that is neither listed nor a saved custom voice as stock false', () => {
    expect(mainVoiceOptions(list, [], 'voice_zzz')[0]).toMatchObject({ id: 'voice_zzz', stock: false, available: false })
  })

  it('shows a saved custom voice once when the fetched catalog carries it too, keeping the saved status', () => {
    const catalog: GeminiVoice[] = [...list, { id: 'voice_bbb', displayName: 'Dad', descriptor: null, stock: false }]
    const options = mainVoiceOptions(catalog, custom, 'Kore')
    expect(options.map((o) => o.id)).toEqual(['Kore', 'Orus', 'Puck', 'voice_aaa', 'voice_bbb', 'voice_ccc'])
    expect(options.find((o) => o.id === 'voice_bbb')).toMatchObject({ label: 'Dad (no longer available)', available: false })
  })

  it('never carries a saved voicekey_ credential into a name or label, and marks it invalid and unusable', () => {
    for (const listLoaded of [list, null]) {
      const options = mainVoiceOptions(listLoaded, custom, 'voicekey_secret123')
      expect(options[0]).toMatchObject({ name: 'Invalid voice', label: 'Invalid voice', stock: true, available: false, invalid: true })
      expect(JSON.stringify(options.map((o) => [o.name, o.label, o.description]))).not.toContain('secret123')
    }
  })

  it('keeps a voicekey_ stored value as the option id so the stored setting is never rewritten', () => {
    expect(mainVoiceOptions(list, [], 'voicekey_secret123')[0]?.id).toBe('voicekey_secret123')
  })

  it('shows a saved voicekey_ fallback with the generic label too', () => {
    for (const listLoaded of [list, null]) {
      const options = fallbackOptions(listLoaded, 'voicekey_secret123')
      expect(options[0]).toMatchObject({ name: 'Invalid voice', label: 'Invalid voice', invalid: true })
      expect(JSON.stringify(options.map((o) => [o.name, o.label]))).not.toContain('secret123')
    }
  })
})

describe('fallbackOptions', () => {
  it('returns only the stock entries: no custom voice and no "any" entry', () => {
    const mixed: GeminiVoice[] = [...list, { id: 'voice_aaa', displayName: 'Mum', descriptor: null, stock: false }]
    expect(fallbackOptions(mixed, 'Kore').map((o) => o.id)).toEqual(['Kore', 'Orus', 'Puck'])
  })

  it('with no list loaded offers only the saved fallback and Orus, the two values the setter accepts', () => {
    expect(fallbackOptions(null, 'Kore').map((o) => o.id)).toEqual(['Kore', 'Orus'])
    expect(fallbackOptions(null, undefined).map((o) => o.id)).toEqual(['Orus'])
    expect(fallbackOptions(null, 'Orus').map((o) => o.id)).toEqual(['Orus'])
  })

  it('keeps a saved fallback the loaded list lacks as "(not available)"', () => {
    const options = fallbackOptions(list, 'Zephyr')
    expect(options[0]).toMatchObject({ id: 'Zephyr', label: 'Zephyr (not available)', available: false })
    expect(options.slice(1).map((o) => o.id)).toEqual(['Kore', 'Orus', 'Puck'])
  })
})

describe('voiceName', () => {
  it('gives the plain name for the audition announcement, never the unavailable suffix', () => {
    const options = mainVoiceOptions(list, custom, 'Zephyr')
    expect(voiceName(options, 'voice_bbb')).toBe('Dad')
    expect(voiceName(options, 'Kore')).toBe('Kore')
    expect(voiceName(options, 'Zephyr')).toBe('Zephyr')
  })

  it('falls back to the id for a voice no option holds, and to Orus when none is saved', () => {
    expect(voiceName([], 'Kore')).toBe('Kore')
    expect(voiceName([], undefined)).toBe('Orus')
  })

  it('names a voicekey_ value as the generic label, with or without an option for it', () => {
    expect(voiceName(mainVoiceOptions(list, [], 'voicekey_secret123'), 'voicekey_secret123')).toBe('Invalid voice')
    expect(voiceName([], 'voicekey_secret123')).toBe('Invalid voice')
  })
})

describe('voiceStatusText', () => {
  it('words each stored status', () => {
    expect(voiceStatusText('checked')).toBe('Checked')
    expect(voiceStatusText('notChecked')).toBe('Not checked')
    expect(voiceStatusText('unavailable')).toBe('No longer available')
  })
})

describe('nextFocusAfterRemove', () => {
  it('moves to the voice that takes the removed row place, else the one before it', () => {
    expect(nextFocusAfterRemove(custom, 'voice_aaa')).toBe('voice_bbb')
    expect(nextFocusAfterRemove(custom, 'voice_bbb')).toBe('voice_ccc')
    expect(nextFocusAfterRemove(custom, 'voice_ccc')).toBe('voice_bbb')
  })

  it('has no target when the removed voice was the last one, so focus goes to the ID field', () => {
    expect(nextFocusAfterRemove([custom[0]!], 'voice_aaa')).toBeNull()
  })
})
