// Types for Gemini voices and voice errors (#2932); kept out of model.ts, which is at the file-size cap.

import type { GeminiErrorCode } from './model'

/** The voice error codes added to `GeminiErrorCode` in model.ts. */
export type GeminiVoiceErrorCode = 'gemini_custom_voice_unavailable' | 'gemini_sidecar_outdated'

/** A prebuilt Gemini voice from `voice.gemini.listVoices`, in API order; `descriptor` is null when Google gives none. */
export interface GeminiVoice { id: string; displayName: string; descriptor: string | null }

/** `notChecked`: added with no key; `unavailable`: a later check found no such voice (kept, shown as no longer available). */
export type CustomVoiceStatus = 'checked' | 'notChecked' | 'unavailable'

/** A saved custom voice, from `Settings.voiceGeminiCustomVoices`. */
export interface CustomVoice { id: string; displayName: string; status: CustomVoiceStatus }

/** The `voice-gemini-error` event: a failure after the call returned. `replyId` and `text` are present for `replies`. */
export interface GeminiVoiceErrorEvent { mode: 'dictation' | 'replies'; code: GeminiErrorCode; message: string; replyId?: string; text?: string }

/** The Settings fields for custom voices and the spoken-replies voice; absent reads as no custom voices and the default voice. */
export interface GeminiVoiceSettings { voiceGeminiCustomVoices?: CustomVoice[]; voiceRepliesGeminiVoice?: string }
