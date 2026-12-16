// Types for Gemini voices and voice errors (#2932); re-exported from model.ts, which is at the file-size cap.

import type { GeminiErrorCode } from './model'

/** A prebuilt Gemini voice from `voice.gemini.listVoices`, in API order; `descriptor` is null when Google gives none. */
export interface GeminiVoice { id: string; displayName: string; descriptor: string | null }

/** `notChecked`: added with no key; `unavailable`: a later check found no such voice (kept, shown as no longer available). */
export type CustomVoiceStatus = 'checked' | 'notChecked' | 'unavailable'

/** A saved custom voice, from `Settings.voiceGeminiCustomVoices`. */
export interface CustomVoice { id: string; displayName: string; status: CustomVoiceStatus }

/** The `voice-gemini-error` event: a failure after the call returned. `replyId` and `text` are present for `replies`. */
export interface GeminiVoiceErrorEvent { mode: 'dictation' | 'replies'; code: GeminiErrorCode; message: string; replyId?: string; text?: string }
