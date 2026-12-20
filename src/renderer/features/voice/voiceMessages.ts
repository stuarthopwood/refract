import type { VoiceErrorCode, VoiceOutcome } from '../../../shared/ipc-voice'
import { geminiErrorText } from '../settings/gemini-voice-text'

export type VoiceErrorAction = 'download' | 'retry' | 'dismiss' | 'useLocal' | 'useGemini'

/** The visible text of the one action every Gemini error offers. */
export const USE_LOCAL_LABEL = 'Use local this time'

/** The visible text of the second action beside Download model when the local route lacks its speech model. */
export const USE_GEMINI_LABEL = 'Use Gemini'

/** The Gemini failures the `voice-gemini-error` event and `voice.startRecording` / `voice.speak` carry. */
export const GEMINI_VOICE_ERROR_CODES = [
  'gemini_missing_key',
  'gemini_invalid_key',
  'gemini_offline',
  'gemini_rate_limited',
  'gemini_error',
  'gemini_custom_voice_unavailable',
  'gemini_sidecar_outdated'
] as const
export type GeminiVoiceErrorCode = (typeof GEMINI_VOICE_ERROR_CODES)[number]

/** The fixed sentence for a Gemini code; the backend's own message is never shown. */
export function geminiVoiceText(code: GeminiVoiceErrorCode): string {
  return geminiErrorText({ code, message: '' })
}

export interface VoiceMessage {
  message: string
  action: VoiceErrorAction
  /** The button text for `download` and `dismiss`; `retry` always reads "Retry" (RetryButton). */
  actionLabel: string
  /** A second button after the main action; shown only when the caller can run it (Use Gemini needs a saved key). */
  secondary?: { action: 'useGemini'; actionLabel: string }
}

const MIC_SETTING_HINT = 'Let desktop apps access your microphone in Windows Settings, then try again.'

// The backend's own error text is never shown: it may carry paths or sidecar output, and these lines are the tested wording.
export const VOICE_MESSAGES: Record<VoiceErrorCode | GeminiVoiceErrorCode, VoiceMessage> = {
  model_missing: {
    message: 'Local dictation needs the speech model.',
    action: 'download',
    actionLabel: 'Download model',
    secondary: { action: 'useGemini', actionLabel: USE_GEMINI_LABEL }
  },
  model_corrupt: { message: 'The voice model failed its check and was removed.', action: 'download', actionLabel: 'Download again' },
  mic_unavailable: { message: `Refract could not open the microphone. ${MIC_SETTING_HINT}`, action: 'retry', actionLabel: 'Retry' },
  mic_disconnected: { message: 'The microphone was disconnected, so nothing was transcribed.', action: 'retry', actionLabel: 'Retry' },
  mic_silent: { message: `The microphone is silent. ${MIC_SETTING_HINT}`, action: 'retry', actionLabel: 'Retry' },
  busy: { message: 'Another recording is already in progress.', action: 'dismiss', actionLabel: 'Dismiss' },
  internal: { message: 'Voice input hit an unexpected problem.', action: 'retry', actionLabel: 'Retry' },
  'voice-disabled': { message: 'Voice input is turned off in Settings.', action: 'dismiss', actionLabel: 'Dismiss' },
  'insufficient-space': { message: 'There is not enough free disk space to download the voice model.', action: 'retry', actionLabel: 'Retry' },
  network: { message: 'The voice model download lost its connection.', action: 'retry', actionLabel: 'Retry' },
  ...Object.fromEntries(
    GEMINI_VOICE_ERROR_CODES.map((code) => [code, { message: geminiVoiceText(code), action: 'useLocal', actionLabel: USE_LOCAL_LABEL }])
  ) as Record<GeminiVoiceErrorCode, VoiceMessage>
}

/** An unknown code (a newer backend) reads as `internal`. With no local model, "Use local this time" cannot work, so a Gemini error offers the download instead. */
export function voiceMessageFor(code: string, localModelReady = true): VoiceMessage {
  const entry = Object.hasOwn(VOICE_MESSAGES, code) ? VOICE_MESSAGES[code as keyof typeof VOICE_MESSAGES] : VOICE_MESSAGES.internal
  return entry.action === 'useLocal' && !localModelReady ? { ...entry, action: 'download', actionLabel: 'Download model' } : entry
}

export const ANNOUNCE_LISTENING = 'Listening'
export const ANNOUNCE_TRANSCRIBING = 'Transcribing'
export const ANNOUNCE_INSERTED = 'Dictation inserted'
/** Announced once when a Live conversation ends. */
export const ANNOUNCE_LIVE_ENDED = 'Live conversation ended'

const OUTCOME_ANNOUNCEMENTS: Record<VoiceOutcome['kind'], string> = {
  cancelled: 'Dictation cancelled',
  'too-short': 'Too short, nothing recorded',
  empty: 'No speech heard'
}

export function outcomeAnnouncement(kind: VoiceOutcome['kind']): string {
  return OUTCOME_ANNOUNCEMENTS[kind]
}

export function downloadAnnouncement(percent: number): string {
  return `Downloading voice model, ${percent} percent`
}

/** The 10-percent bucket of a download (0 to 100), so a screen reader hears ten updates, not one per chunk. */
export function percentOf(downloadedBytes: number, totalBytes: number): number {
  if (totalBytes <= 0) return 0
  return Math.min(100, Math.floor((downloadedBytes / totalBytes) * 100))
}

/** Returns the percent to announce when it enters a new 10-percent bucket, else null. */
export function createProgressThrottle(): (percent: number) => number | null {
  let lastBucket = -1
  return (percent) => {
    const bucket = Math.floor(percent / 10) * 10
    if (bucket === lastBucket) return null
    lastBucket = bucket
    return bucket
  }
}

export type AnnouncementDeduper = ((text: string) => string | null) & { reset(): void }

/** Returns the text when it differs from the last one given, else null; `reset` forgets the last text. */
export function createAnnouncementDeduper(): AnnouncementDeduper {
  let last: string | null = null
  const dedupe = (text: string): string | null => {
    if (text === last) return null
    last = text
    return text
  }
  return Object.assign(dedupe, { reset: () => { last = null } })
}

/** Maps each download percent to the text worth announcing, else null; a null percent (download over) rearms both guards so the next download is heard from its start. */
export function createDownloadAnnouncer(dedupe: AnnouncementDeduper): (percent: number | null) => string | null {
  let throttle = createProgressThrottle()
  return (percent) => {
    if (percent === null) {
      throttle = createProgressThrottle()
      dedupe.reset()
      return null
    }
    const bucket = throttle(percent)
    return bucket === null ? null : dedupe(downloadAnnouncement(bucket))
  }
}
