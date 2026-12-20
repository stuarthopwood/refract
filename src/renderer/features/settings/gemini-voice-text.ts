import type { IpcError } from '../../../shared/ipc'
import type { AnyGeminiErrorCode } from '../../../shared/gemini-voice'
import type { LiveErrorCode } from '../../../shared/ipc-voice'
import type { GeminiThinkingLevel, Settings, VoiceMode } from '../../../shared/model'
import { effectiveProvider } from '@/state/voice-gemini-store'

/** Google's Gemini API terms, opened through ExternalLink. */
export const GEMINI_TERMS_URL = 'https://aistudio.google.com/docs/terms'

/** The label of the link to Google's explanation of how it uses the data. */
export const GEMINI_DATA_LINK_LABEL = 'How Google uses this data'

/** Google's guide to replicating a voice, and its table of API quota tiers; both open through ExternalLink. */
export const GEMINI_VOICE_GUIDE_URL = 'https://aistudio.google.com/docs/voice-replication'
export const GEMINI_QUOTA_TIERS_URL = 'https://ai.google.dev/gemini-api/docs/rate-limits'

/** Why the Gemini option is disabled while no key is saved. */
export const GEMINI_NO_KEY_REASON = 'Add a Gemini API key first.'

/** Shown by every voice page while the saved-key status has not been read, so a saved Gemini choice never reads as "no key". */
export const GEMINI_KEY_CHECKING_TEXT = 'Checking the Gemini API key…'

/** Shown once the key status read has failed; the shared Retry sits beside it. */
export const GEMINI_KEY_CHECK_FAILED_TEXT = "Couldn't check the Gemini API key."

const ERROR_TEXT: Record<AnyGeminiErrorCode | LiveErrorCode, string> = {
  gemini_missing_key: 'Add a Gemini API key in Settings.',
  gemini_invalid_key: 'Google rejected the Gemini API key.',
  gemini_offline: 'Could not reach Google. Check your connection.',
  gemini_rate_limited: 'Gemini is rate limited or out of quota.',
  gemini_error: 'Gemini returned an error.',
  keystore_unavailable: 'Windows Credential Manager is unavailable.',
  gemini_custom_voice_unavailable: 'Custom voices need a paid Gemini API tier (Tier 1 or higher for text to speech).',
  gemini_sidecar_outdated: 'The voice component is out of date. Reinstall Refract.',
  gemini_voice_rejected: 'Gemini rejected the chosen voice because it needs Paid Tier 3. Pick another voice in Voice settings.',
  live_local_unavailable: "Local Live isn't available yet. Add a Gemini key in Voice settings.",
  live_agent_gone: 'Live conversation ended because the Personal Agent stopped.'
}

/** The sentence for a typed Gemini or Live error; any other code shows the backend's own message. */
export function geminiErrorText(error: Pick<IpcError, 'message'> & { code: string }): string {
  return ERROR_TEXT[error.code as AnyGeminiErrorCode | LiveErrorCode] ?? error.message
}

/** What the backend knows about a failed Gemini call; each part is absent when unknown. */
export interface FailureDetail {
  model?: string | undefined
  status?: number | undefined
  reason?: string | undefined
}

/** "Model X, status N. Google said: reason." with each absent part left out; null when none is known. */
export function failureDetailLine({ model, status, reason }: FailureDetail): string | null {
  const facts: string[] = []
  if (model) facts.push(`Model ${model}`)
  if (status !== undefined) facts.push(`${facts.length > 0 ? 's' : 'S'}tatus ${status}`)
  const sentences: string[] = []
  if (facts.length > 0) sentences.push(`${facts.join(', ')}.`)
  if (reason) sentences.push(`Google said: ${reason.replace(/[.!?]+$/, '')}.`)
  return sentences.length > 0 ? sentences.join(' ') : null
}

/** The copy and its detail line as one sentence run, for the live region that announces a failure. */
export function geminiFailureText(error: Pick<IpcError, 'message'> & { code: string } & FailureDetail): string {
  return [geminiErrorText(error), failureDetailLine(error)].filter(Boolean).join(' ')
}

type ModelKey = 'voiceLiveModel' | 'voiceDictationModel' | 'voiceRepliesModel'

/** One voice mode: its id, its label and blurb, and the setting that stores its model. */
export interface VoiceModeDescriptor {
  mode: VoiceMode
  label: string
  description: string
  modelKey: ModelKey
}

/** The three voice modes in the order they show. */
export const VOICE_MODES: VoiceModeDescriptor[] = [
  { mode: 'live', label: 'Live conversation', description: 'Talk with the Personal Agent and hear it answer.', modelKey: 'voiceLiveModel' },
  { mode: 'dictation', label: 'Dictation', description: 'Turn push-to-talk speech into message text.', modelKey: 'voiceDictationModel' },
  { mode: 'replies', label: 'Spoken replies', description: 'Read the Personal Agent replies aloud.', modelKey: 'voiceRepliesModel' }
]

/** The Live thinking levels in the order they show. */
export const THINKING_LEVELS: { value: GeminiThinkingLevel; label: string }[] = [
  { value: 'minimal', label: 'Minimal' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' }
]

/** The modes whose effective provider is Gemini; empty hides the privacy notice. */
export function geminiModesInUse(settings: Settings, keySet: boolean): VoiceModeDescriptor[] {
  return VOICE_MODES.filter(({ mode }) => effectiveProvider(settings, keySet, mode) === 'gemini')
}

/** "Live conversation", "Live conversation and Dictation", "A, B and C". */
export function geminiNoticeText(modes: VoiceModeDescriptor[]): string {
  const names = modes.map((entry) => entry.label)
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join('')
  return `${list} ${names.length > 1 ? 'send' : 'sends'} audio and text to Google while set to Gemini.`
}
