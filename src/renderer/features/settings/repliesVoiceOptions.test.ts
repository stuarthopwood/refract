import { describe, expect, it } from 'vitest'
import type { CustomVoice, GeminiVoice } from '../../../shared/gemini-voice'
import { nextFocusAfterRemove, repliesVoiceOptions, voiceStatusText } from './repliesVoiceOptions'

const prebuilt: GeminiVoice[] = [
  { id: 'Kore', displayName: 'Kore', descriptor: 'Firm' },
  { id: 'Puck', displayName: 'Puck', descriptor: null }
]
const custom: CustomVoice[] = [
  { id: 'voice_aaa', displayName: 'Mum', status: 'checked' },
  { id: 'voice_bbb', displayName: 'Dad', status: 'unavailable' },
  { id: 'voice_ccc', displayName: 'Nan', status: 'notChecked' }
]

describe('repliesVoiceOptions', () => {
  it('groups prebuilt voices before custom voices, by id, and leaves the Default voice item to the select', () => {
    const view = repliesVoiceOptions(prebuilt, custom, undefined)
    expect(view.options).toEqual([])
    expect(view.groups).toEqual([
      { label: 'Prebuilt voices', options: ['Kore', 'Puck'] },
      { label: 'Custom voices', options: ['voice_aaa', 'voice_bbb', 'voice_ccc'] }
    ])
  })

  it('shows names, a descriptor only where there is one, and marks a rejected custom voice as no longer available', () => {
    const view = repliesVoiceOptions(prebuilt, custom, undefined)
    expect(view.label('Kore')).toBe('Kore')
    expect(view.description('Kore')).toBe('Firm')
    expect(view.description('Puck')).toBeUndefined()
    expect(view.label('voice_aaa')).toBe('Mum')
    expect(view.label('voice_bbb')).toBe('Dad (no longer available)')
    expect(view.description('voice_aaa')).toBeUndefined()
  })

  it('keeps a saved choice visible before the voice list has loaded', () => {
    const view = repliesVoiceOptions(null, [], 'Kore')
    expect(view.options).toEqual(['Kore'])
    expect(view.label('Kore')).toBe('Kore')
  })

  it('does not duplicate a saved choice that is in a group', () => {
    expect(repliesVoiceOptions(prebuilt, custom, 'voice_aaa').options).toEqual([])
  })

  it('names the selected voice for the audition announcement, Default voice when none', () => {
    const view = repliesVoiceOptions(prebuilt, custom, undefined)
    expect(view.label('voice_ccc')).toBe('Nan')
    expect(view.nameFor(undefined)).toBe('Default voice')
    expect(view.nameFor('voice_aaa')).toBe('Mum')
    expect(view.nameFor('voice_bbb')).toBe('Dad')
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
