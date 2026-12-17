// Types for Gemini voices and voice errors; kept out of model.ts, which is at the file-size cap.

import type { GeminiErrorCode } from './model'

/** The voice error codes that extend `GeminiErrorCode` from model.ts. */
export type GeminiVoiceErrorCode = 'gemini_custom_voice_unavailable' | 'gemini_sidecar_outdated'

/** Every Gemini error code, including the voice ones; use this where a code may come from a voice call. */
export type AnyGeminiErrorCode = GeminiErrorCode | GeminiVoiceErrorCode

/** A prebuilt Gemini voice from `voice.gemini.listVoices`, in API order; `descriptor` is null when Google gives none. */
export interface GeminiVoice { id: string; displayName: string; descriptor: string | null }

/** `notChecked`: added with no key; `unavailable`: a later check found no such voice (kept, shown as no longer available). */
export type CustomVoiceStatus = 'checked' | 'notChecked' | 'unavailable'

/** A saved custom voice, from `Settings.voiceGeminiCustomVoices`. */
export interface CustomVoice { id: string; displayName: string; status: CustomVoiceStatus }

/** Every sample audition speaks under a reply ID with this prefix, so its failure can be told from a real reply's. */
export const AUDITION_REPLY_PREFIX = 'audition-'

/** What a failed Gemini call adds to its code and message; each field is present only when known. */
export interface GeminiFailureFields {
  /** The model that failed. */
  model?: string
  /** Google's HTTP status; present only when Google answered. */
  status?: number
  /** Google's scrubbed reason for the refusal. */
  reason?: string
}

/** The `voice-gemini-error` event: a failure after the call returned. `replyId` and `text` are present for `replies`. */
export interface GeminiVoiceErrorEvent extends GeminiFailureFields {
  mode: 'dictation' | 'replies'
  code: AnyGeminiErrorCode
  message: string
  replyId?: string
  text?: string
}

declare module './model' {
  /** The custom voices and spoken-replies voice; absent reads as no custom voices and the default voice. */
  interface Settings { voiceGeminiCustomVoices?: CustomVoice[]; voiceRepliesGeminiVoice?: string }
}
