import { describe, expect, it } from 'vitest'
import { auditionReducer, IDLE_AUDITION, type AuditionState } from './auditionState'

const playing = (sawSpeaking = false): AuditionState => ({ playing: true, sawSpeaking, announcement: 'Playing sample of Kore' })

describe('auditionReducer', () => {
  it('announces the voice when the sample starts and shows Stop', () => {
    expect(auditionReducer(IDLE_AUDITION, { type: 'started', voiceName: 'Kore' })).toEqual({ playing: true, sawSpeaking: false, announcement: 'Playing sample of Kore' })
  })

  it('does not finish before speech has been heard, so reply speech ending first cannot cut the sample short', () => {
    const next = auditionReducer(playing(false), { type: 'speaking', speaking: false })
    expect(next.playing).toBe(true)
    expect(next.announcement).toBe('Playing sample of Kore')
  })

  it('finishes with "Sample finished" once speech was heard and then ended', () => {
    const heard = auditionReducer(playing(false), { type: 'speaking', speaking: true })
    expect(heard.sawSpeaking).toBe(true)
    expect(auditionReducer(heard, { type: 'speaking', speaking: false })).toEqual({ playing: false, sawSpeaking: false, announcement: 'Sample finished' })
  })

  it('stops at once with "Stopped", even before any speech was heard', () => {
    expect(auditionReducer(playing(false), { type: 'stopped' })).toEqual({ playing: false, sawSpeaking: false, announcement: 'Stopped' })
  })

  it('keeps the last announcement when nothing is playing, so an unrelated reply changes nothing', () => {
    const done = { ...IDLE_AUDITION, announcement: 'Sample finished' }
    expect(auditionReducer(done, { type: 'speaking', speaking: true })).toBe(done)
    expect(auditionReducer(done, { type: 'speaking', speaking: false })).toBe(done)
    expect(auditionReducer(done, { type: 'stopped' })).toBe(done)
  })
})
