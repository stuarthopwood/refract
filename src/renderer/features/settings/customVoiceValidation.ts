import type { CustomVoice } from '../../../shared/gemini-voice'

/** Mirrors FR-V2: the most custom voices Refract stores, and the longest display name. */
export const MAX_CUSTOM_VOICES = 20
export const MAX_VOICE_NAME_CHARS = 40

const VOICE_ID = /^voice_[A-Za-z0-9]{1,64}$/

/** The field the message belongs to, so the form can show it under that field. */
export interface CustomVoiceProblem {
  field: 'id' | 'name'
  message: string
}

/** The same order as the backend: ID format, name rules, then duplicates; null when the pair can be sent. */
export function validateCustomVoice(id: string, displayName: string, existing: CustomVoice[]): CustomVoiceProblem | null {
  if (id.startsWith('voicekey_')) {
    return { field: 'id', message: 'Voice keys (voicekey_) are not accepted. Use the stored voice ID that starts with voice_.' }
  }
  if (!VOICE_ID.test(id)) {
    return { field: 'id', message: 'Enter a voice ID that starts with voice_ followed by letters and numbers.' }
  }
  if (displayName === '') return { field: 'name', message: 'Enter a display name.' }
  if ([...displayName].length > MAX_VOICE_NAME_CHARS) return { field: 'name', message: `Use ${MAX_VOICE_NAME_CHARS} characters or fewer for the display name.` }
  if (/\p{Cc}/u.test(displayName)) return { field: 'name', message: 'The display name cannot contain control characters.' }
  if (existing.some((voice) => voice.id === id)) return { field: 'id', message: 'This voice ID is already added.' }
  if (existing.some((voice) => voice.displayName.toLowerCase() === displayName.toLowerCase())) {
    return { field: 'name', message: 'Another custom voice already has this name.' }
  }
  if (existing.length >= MAX_CUSTOM_VOICES) return { field: 'id', message: `You can add up to ${MAX_CUSTOM_VOICES} custom voices. Remove one first.` }
  return null
}
