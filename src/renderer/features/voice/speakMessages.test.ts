import { describe, expect, test } from 'vitest'
import type { SpeakErrorCode } from '../../../shared/ipc-voice'
import { GEMINI_VOICE_ERROR_CODES } from './voiceMessages'
import {
  ANNOUNCE_REPLY_CAPPED,
  ANNOUNCE_SPEAKING,
  ANNOUNCE_SPEECH_STOPPED,
  SPEAK_MESSAGES,
  createSpeechAnnouncer,
  speakMessageFor,
  type SpeechObservation
} from './speakMessages'

const quiet: SpeechObservation = { speakingReplyId: null, stopRequests: 0, cappedReplyId: null }
const speaking = (replyId: string, extra: Partial<SpeechObservation> = {}): SpeechObservation => ({ ...quiet, speakingReplyId: replyId, ...extra })

describe('SPEAK_MESSAGES', () => {
  const codes = Object.keys(SPEAK_MESSAGES) as (SpeakErrorCode | (typeof GEMINI_VOICE_ERROR_CODES)[number])[]
  const localCodes = codes.filter((code) => !(GEMINI_VOICE_ERROR_CODES as readonly string[]).includes(code))

  test('Given each of the ten speech error codes, Then it has a message', () => {
    expect(localCodes).toHaveLength(10)
    for (const code of codes) expect(SPEAK_MESSAGES[code].message).not.toBe('')
  })

  test('Given each Gemini error code, Then the message keeps the reply on screen and the only action is Use local this time', () => {
    for (const code of GEMINI_VOICE_ERROR_CODES) {
      const entry = speakMessageFor(code)
      expect(entry).toMatchObject({ action: 'useLocal', actionLabel: 'Use local this time' })
      expect(entry.message).toMatch(/ The reply is still on screen\.$/)
    }
    expect(speakMessageFor('gemini_invalid_key').message).toBe('Google rejected the Gemini API key. The reply is still on screen.')
    expect(speakMessageFor('gemini_custom_voice_unavailable').message).toContain('paid Gemini API tier')
  })

  test('Given a code with an action, Then the button text names it', () => {
    expect(speakMessageFor('tts_model_missing')).toMatchObject({ action: 'download', actionLabel: 'Download speech model' })
    expect(speakMessageFor('tts_model_corrupt')).toMatchObject({ action: 'download', actionLabel: 'Download speech model' })
    expect(speakMessageFor('clip_missing')).toMatchObject({ action: 'choose-clip', actionLabel: 'Choose clip' })
    expect(speakMessageFor('clip_invalid')).toMatchObject({ action: 'choose-clip', actionLabel: 'Choose clip' })
    for (const code of ['audio_output_unavailable', 'busy', 'internal'] as const) {
      expect(speakMessageFor(code)).toMatchObject({ action: 'retry', actionLabel: 'Retry' })
    }
  })

  test('Given speech paused for a recording, Then the message has no action', () => {
    expect(speakMessageFor('recording-active')).toEqual({ message: 'Speech paused while recording', action: null, actionLabel: '' })
  })

  test('Given a code a correct renderer never triggers, or an unknown one, Then it reads as internal', () => {
    expect(speakMessageFor('not-personal-agent')).toEqual(speakMessageFor('internal'))
    expect(speakMessageFor('replies-disabled')).toEqual(speakMessageFor('internal'))
    expect(speakMessageFor('from-a-newer-backend')).toEqual(speakMessageFor('internal'))
  })

  test('Given a backend error text with a path or reply words, Then the shown message is only the fixed wording', () => {
    const shown = codes.map((code) => SPEAK_MESSAGES[code].message).join('\n')
    expect(shown).not.toMatch(/[A-Za-z]:\\|\/Users\/|sidecar/i)
  })
})

describe('createSpeechAnnouncer', () => {
  test('Given a reply with three sentences, Then Speaking is announced once', () => {
    const next = createSpeechAnnouncer()
    expect(next(quiet)).toBeNull()
    expect(next(speaking('1:a'))).toBe(ANNOUNCE_SPEAKING)
    expect(next(speaking('1:a'))).toBeNull()
    expect(next(speaking('1:a'))).toBeNull()
  })

  test('Given a second reply, Then Speaking is announced again', () => {
    const next = createSpeechAnnouncer()
    expect(next(speaking('1:a'))).toBe(ANNOUNCE_SPEAKING)
    expect(next(quiet)).toBeNull()
    expect(next(speaking('1:b'))).toBe(ANNOUNCE_SPEAKING)
  })

  test('Given the developer stops speech that is playing, Then Speech stopped is announced once', () => {
    const next = createSpeechAnnouncer()
    next(speaking('1:a'))
    expect(next(speaking('1:a', { stopRequests: 1 }))).toBe(ANNOUNCE_SPEECH_STOPPED)
    expect(next({ ...quiet, stopRequests: 1 })).toBeNull()
  })

  test('Given a stop while nothing is speaking, Then nothing is announced', () => {
    const next = createSpeechAnnouncer()
    next(quiet)
    expect(next({ ...quiet, stopRequests: 1 })).toBeNull()
  })

  test('Given stops before it was mounted, Then they are not announced', () => {
    const next = createSpeechAnnouncer()
    expect(next({ ...speaking('1:a'), stopRequests: 4 })).toBe(ANNOUNCE_SPEAKING)
  })

  test('Given the length cap of the announced reply, Then the rest is on screen is announced once', () => {
    const next = createSpeechAnnouncer()
    next(speaking('1:a'))
    expect(next(speaking('1:a', { cappedReplyId: '1:a' }))).toBe(ANNOUNCE_REPLY_CAPPED)
    expect(next(speaking('1:a', { cappedReplyId: '1:a' }))).toBeNull()
  })
})
