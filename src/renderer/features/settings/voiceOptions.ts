import type { CustomVoice, CustomVoiceStatus, GeminiVoice } from '../../../shared/gemini-voice'

const NO_LONGER_AVAILABLE = ' (no longer available)'
const NOT_AVAILABLE = ' (not available)'
const VOICE_KEY_PREFIX = 'voicekey_'

/** What a stored `voicekey_` value reads as: it is a credential, so it is never shown, named or announced. */
export const INVALID_VOICE_LABEL = 'Invalid voice'

/** What the pickers hold in place of a saved `voicekey_` value: a native form control mirrors a select's values into the page, so the credential must never reach one. */
export const INVALID_VOICE_OPTION_ID = '__invalid_voice__'

/** The id a picker item carries: the option's own, except a `voicekey_` value, which reads as the placeholder. */
export function pickerId(option: VoiceOption): string {
  return option.invalid === true ? INVALID_VOICE_OPTION_ID : option.id
}

/** The picker's value for a stored voice id, given the options that hold it. */
export function pickerValue(options: VoiceOption[], id: string): string {
  const option = options.find((entry) => entry.id === id)
  return option === undefined ? id : pickerId(option)
}

/** The voice used until one is chosen; it mirrors the Rust default, and is the one name the fallback setter accepts with no list loaded. */
export const DEFAULT_VOICE = 'Orus'

/** One item of the voice picker. */
export interface VoiceOption {
  id: string
  /** The plain name, for announcements; it never carries a status suffix. */
  name: string
  /** What the select shows: the name, plus a suffix when the voice is not usable. */
  label: string
  description?: string
  /** True for a voice Google lists; false for a saved custom voice. */
  stock: boolean
  /** False for a saved voice the loaded list lacks, or a custom voice a later check could not find. */
  available: boolean
  /** True for a saved `voicekey_` value: unusable, shown only by the generic label, never classed as a custom voice. */
  invalid?: boolean
}

function fromListed(voice: GeminiVoice): VoiceOption {
  const option: VoiceOption = { id: voice.id, name: voice.displayName, label: voice.displayName, stock: voice.stock, available: true }
  return voice.descriptor === null ? option : { ...option, description: voice.descriptor }
}

function fromCustom(voice: CustomVoice): VoiceOption {
  const available = voice.status !== 'unavailable'
  return { id: voice.id, name: voice.displayName, label: available ? voice.displayName : `${voice.displayName}${NO_LONGER_AVAILABLE}`, stock: false, available }
}

/** A saved choice no option holds; it only reads "(not available)" once a list has loaded, since before that it cannot be judged. */
function unlisted(id: string, listLoaded: boolean): VoiceOption {
  if (id.startsWith(VOICE_KEY_PREFIX)) return { id, name: INVALID_VOICE_LABEL, label: INVALID_VOICE_LABEL, stock: true, available: false, invalid: true }
  const stock = !id.startsWith('voice_')
  return { id, name: id, label: listLoaded ? `${id}${NOT_AVAILABLE}` : id, stock, available: !listLoaded }
}

/** The one picker's items: the fetched list (null while not loaded), then the saved custom voices; a saved voice neither holds stays selected, first. */
export function mainVoiceOptions(list: GeminiVoice[] | null, customVoices: CustomVoice[], saved: string | undefined): VoiceOption[] {
  const savedIds = new Set(customVoices.map((voice) => voice.id))
  const options = [...(list ?? []).filter((voice) => !savedIds.has(voice.id)).map(fromListed), ...customVoices.map(fromCustom)]
  const selected = saved ?? DEFAULT_VOICE
  return options.some((option) => option.id === selected) ? options : [unlisted(selected, list !== null), ...options]
}

/** The Live fallback menu: stock entries only, no custom voice and no "any" entry; with no list it is the saved fallback and Orus, which the setter accepts then. */
export function fallbackOptions(list: GeminiVoice[] | null, saved: string | undefined): VoiceOption[] {
  const selected = saved ?? DEFAULT_VOICE
  if (list === null) return [...(selected === DEFAULT_VOICE ? [] : [unlisted(selected, false)]), fromListed({ id: DEFAULT_VOICE, displayName: DEFAULT_VOICE, descriptor: null, stock: true })]
  const options = list.filter((voice) => voice.stock).map(fromListed)
  return options.some((option) => option.id === selected) ? options : [unlisted(selected, true), ...options]
}

/** The voice's plain name for announcements (an unset voice reads as Orus); unlike `label` it never carries a suffix. */
export function voiceName(options: VoiceOption[], id: string | undefined): string {
  const selected = id ?? DEFAULT_VOICE
  if (selected.startsWith(VOICE_KEY_PREFIX)) return INVALID_VOICE_LABEL
  return options.find((option) => option.id === selected)?.name ?? selected
}

/** The status word beside a custom voice's ID. */
export function voiceStatusText(status: CustomVoiceStatus): string {
  if (status === 'checked') return 'Checked'
  return status === 'notChecked' ? 'Not checked' : 'No longer available'
}

/** The voice whose Remove button takes focus once `removedId` is gone; null sends focus to the ID field. */
export function nextFocusAfterRemove(voices: CustomVoice[], removedId: string): string | null {
  const index = voices.findIndex((voice) => voice.id === removedId)
  return (voices[index + 1] ?? voices[index - 1])?.id ?? null
}
