import type { SpeakErrorCode } from '../../../shared/ipc-voice'
import { GEMINI_VOICE_ERROR_CODES, USE_LOCAL_LABEL, geminiVoiceText, type GeminiVoiceErrorCode } from './voiceMessages'

export type SpeakErrorAction = 'download' | 'choose-clip' | 'retry' | 'useLocal' | null

export interface SpeakMessage {
  message: string
  action: SpeakErrorAction
  actionLabel: string
}

const INTERNAL: SpeakMessage = { message: 'Spoken replies hit an unexpected problem. The reply is still on screen.', action: 'retry', actionLabel: 'Retry' }

// The backend's own error text is never shown: it may carry paths or sidecar output, and these lines are the tested wording.
export const SPEAK_MESSAGES: Record<SpeakErrorCode | GeminiVoiceErrorCode, SpeakMessage> = {
  tts_model_missing: { message: 'The speech model is not downloaded yet. The reply is still on screen.', action: 'download', actionLabel: 'Download speech model' },
  tts_model_corrupt: { message: 'The speech model failed its check and was removed. The reply is still on screen.', action: 'download', actionLabel: 'Download speech model' },
  clip_missing: { message: 'No voice clip is chosen. The reply is still on screen.', action: 'choose-clip', actionLabel: 'Choose clip' },
  clip_invalid: { message: 'The voice clip could not be used. The reply is still on screen.', action: 'choose-clip', actionLabel: 'Choose clip' },
  audio_output_unavailable: { message: 'Refract could not open the audio output. The reply is still on screen.', action: 'retry', actionLabel: 'Retry' },
  busy: { message: 'Speech is busy with another reply. This reply is still on screen.', action: 'retry', actionLabel: 'Retry' },
  internal: INTERNAL,
  'recording-active': { message: 'Speech paused while recording', action: null, actionLabel: '' },
  // A correct renderer never sends these two, so reaching one is an internal fault.
  'not-personal-agent': INTERNAL,
  'replies-disabled': INTERNAL,
  ...Object.fromEntries(
    GEMINI_VOICE_ERROR_CODES.map((code) => [code, { message: `${geminiVoiceText(code)} The reply is still on screen.`, action: 'useLocal', actionLabel: USE_LOCAL_LABEL }])
  ) as Record<GeminiVoiceErrorCode, SpeakMessage>
}

/** An unknown code (a newer backend) reads as `internal`. */
export function speakMessageFor(code: string): SpeakMessage {
  return Object.hasOwn(SPEAK_MESSAGES, code) ? SPEAK_MESSAGES[code as keyof typeof SPEAK_MESSAGES] : INTERNAL
}

export const ANNOUNCE_SPEAKING = 'Speaking'
export const ANNOUNCE_SPEECH_STOPPED = 'Speech stopped'
export const ANNOUNCE_REPLY_CAPPED = 'The rest is on screen'

/** What the store shows of speech right now; the announcer turns changes of it into at most one line each. */
export interface SpeechObservation {
  speakingReplyId: string | null
  stopRequests: number
  cappedReplyId: string | null
}

/**
 * Maps store changes to the line worth announcing, else null: "Speaking" once per reply, "Speech stopped" for a stop the developer
 * asked for while speech was playing, and the length cap once the reply has been announced. Never per sentence. An error is not
 * announced here: its inline Alert is already a live region, so a line would read it twice.
 */
export function createSpeechAnnouncer(): (observation: SpeechObservation) => string | null {
  let stops: number | null = null
  let wasSpeaking = false
  let announcedReply: string | null = null
  let cappedSeen: string | null = null
  return (observation) => {
    const speakingBefore = wasSpeaking
    wasSpeaking = observation.speakingReplyId !== null
    if (stops === null) stops = observation.stopRequests
    if (observation.stopRequests !== stops) {
      stops = observation.stopRequests
      if (speakingBefore) {
        // A stopped reply is silenced, so a cap reached before the stop is not worth a second line.
        cappedSeen = observation.cappedReplyId
        return ANNOUNCE_SPEECH_STOPPED
      }
    }
    if (observation.speakingReplyId !== null && observation.speakingReplyId !== announcedReply) {
      announcedReply = observation.speakingReplyId
      return ANNOUNCE_SPEAKING
    }
    if (observation.cappedReplyId !== null && observation.cappedReplyId !== cappedSeen && observation.cappedReplyId === announcedReply) {
      cappedSeen = observation.cappedReplyId
      return ANNOUNCE_REPLY_CAPPED
    }
    return null
  }
}
