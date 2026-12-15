import type { IpcError } from '../../../shared/ipc'
import type { GeminiErrorCode, GeminiThinkingLevel, Settings, VoiceMode } from '../../../shared/model'
import { effectiveProvider } from '@/state/voice-gemini-store'

/** Google's Gemini API terms, opened through ExternalLink. */
export const GEMINI_TERMS_URL = 'https://aistudio.google.com/docs/terms'

export const GEMINI_PRIVACY_NOTICE = 'While a mode uses Gemini, its audio and text are sent to Google and handled under the Gemini API terms.'

export const GEMINI_NO_KEY_REASON = 'Add a Gemini API key first.'

export const PERSONA_MAX_LENGTH = 4000

const ERROR_TEXT: Record<GeminiErrorCode, string> = {
  gemini_missing_key: 'Add a Gemini API key in Settings.',
  gemini_invalid_key: 'Google rejected the Gemini API key.',
  gemini_offline: 'Could not reach Google. Check your connection.',
  gemini_rate_limited: 'Gemini is rate limited or out of quota.',
  gemini_error: 'Gemini returned an error.',
  keystore_unavailable: 'Windows Credential Manager is unavailable.'
}

/** The sentence for a typed Gemini error; any other code shows the backend's own message. */
export function geminiErrorText(error: IpcError): string {
  return ERROR_TEXT[error.code as GeminiErrorCode] ?? error.message
}

type ModelKey = 'voiceLiveModel' | 'voiceDictationModel' | 'voiceRepliesModel'

export interface VoiceModeDescriptor {
  mode: VoiceMode
  label: string
  description: string
  modelKey: ModelKey
}

export const VOICE_MODES: VoiceModeDescriptor[] = [
  { mode: 'live', label: 'Live conversation', description: 'Talk with the Personal Agent and hear it answer.', modelKey: 'voiceLiveModel' },
  { mode: 'dictation', label: 'Dictation', description: 'Turn push-to-talk speech into message text.', modelKey: 'voiceDictationModel' },
  { mode: 'replies', label: 'Spoken replies', description: 'Read the Personal Agent replies aloud.', modelKey: 'voiceRepliesModel' }
]

export const THINKING_LEVELS: { value: GeminiThinkingLevel; label: string }[] = [
  { value: 'minimal', label: 'Minimal' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' }
]

/** True when any mode's effective provider is Gemini, so the privacy notice must show. */
export function anyModeUsesGemini(settings: Settings, keySet: boolean): boolean {
  return VOICE_MODES.some(({ mode }) => effectiveProvider(settings, keySet, mode) === 'gemini')
}
