import { describe, expect, test } from 'vitest'
import {
  ANNOUNCE_INSERTED,
  ANNOUNCE_LISTENING,
  ANNOUNCE_TRANSCRIBING,
  createAnnouncementDeduper,
  createDownloadAnnouncer,
  createProgressThrottle,
  downloadAnnouncement,
  outcomeAnnouncement,
  percentOf,
  voiceMessageFor,
  VOICE_MESSAGES
} from './voiceMessages'

const CODES = ['model_missing', 'model_corrupt', 'mic_unavailable', 'mic_disconnected', 'mic_silent', 'busy', 'internal', 'voice-disabled', 'insufficient-space', 'network']

describe('voiceMessages', () => {
  test('Given every error code, Then it has a message and an action', () => {
    for (const code of CODES) {
      const entry = VOICE_MESSAGES[code as keyof typeof VOICE_MESSAGES]
      expect(entry.message.length).toBeGreaterThan(0)
      expect(['download', 'retry', 'dismiss']).toContain(entry.action)
      expect(entry.actionLabel.length).toBeGreaterThan(0)
    }
  })

  test('Given the download codes, Then they offer the named buttons', () => {
    expect(VOICE_MESSAGES.model_missing.actionLabel).toBe('Download model')
    expect(VOICE_MESSAGES.model_corrupt.actionLabel).toBe('Download again')
    expect(VOICE_MESSAGES.network.action).toBe('retry')
  })

  test('Given a microphone failure, Then the message points at the Windows privacy setting', () => {
    expect(voiceMessageFor('mic_silent').message).toContain('Let desktop apps access your microphone')
    expect(voiceMessageFor('mic_unavailable').message).toContain('Let desktop apps access your microphone')
  })

  test('Given an unknown code, Then it reads as internal', () => {
    expect(voiceMessageFor('from_the_future')).toBe(VOICE_MESSAGES.internal)
    expect(voiceMessageFor('constructor')).toBe(VOICE_MESSAGES.internal)
  })

  test('Given a download, When progress arrives, Then it is announced at 0, 10 and 20 percent and not at 11', () => {
    const throttle = createProgressThrottle()
    const heard = [0, 3, 10, 11, 19, 20].map((percent) => throttle(percent))
    expect(heard).toEqual([0, null, 10, null, null, 20])
    expect(downloadAnnouncement(10)).toContain('10 percent')
  })

  test('Given byte counts, Then the percent is floored and bounded', () => {
    expect(percentOf(0, 0)).toBe(0)
    expect(percentOf(399, 800)).toBe(49)
    expect(percentOf(900, 800)).toBe(100)
  })

  test('Given repeated identical state, Then the announcement is not repeated', () => {
    const dedupe = createAnnouncementDeduper()
    expect(dedupe('Listening')).toBe('Listening')
    expect(dedupe('Listening')).toBeNull()
    expect(dedupe('Transcribing')).toBe('Transcribing')
    expect(dedupe('Listening')).toBe('Listening')
  })

  test('Given a download that ended and a new one that starts at 0, Then the first announcement is heard again', () => {
    // Mutation: keep the throttle bucket and the last text across downloads, so the second download's "0 percent" is swallowed.
    const announce = createDownloadAnnouncer(createAnnouncementDeduper())
    expect(announce(0)).toBe(downloadAnnouncement(0))
    expect(announce(5)).toBeNull()
    expect(announce(null)).toBeNull()
    expect(announce(0)).toBe(downloadAnnouncement(0))
  })

  test('Given any message or announcement, Then it carries no transcript text, only fixed wording', () => {
    const transcript = 'my secret dictated sentence'
    const texts = [
      ...Object.values(VOICE_MESSAGES).flatMap((entry) => [entry.message, entry.actionLabel]),
      ANNOUNCE_LISTENING,
      ANNOUNCE_TRANSCRIBING,
      ANNOUNCE_INSERTED,
      ...(['cancelled', 'too-short', 'empty'] as const).map(outcomeAnnouncement),
      downloadAnnouncement(40)
    ]
    // The builders take no transcript argument, so the check is on the finished wording: no braces, quotes or free text slots.
    for (const text of texts) {
      expect(text).not.toContain(transcript)
      expect(text).not.toMatch(/[{}"]|undefined|\[object/)
    }
    expect(ANNOUNCE_INSERTED).toBe('Dictation inserted')
  })
})
