import type { CustomVoice, CustomVoiceStatus, GeminiVoice } from '../../../shared/gemini-voice'

const NO_LONGER_AVAILABLE = ' (no longer available)'

/** What the Spoken replies voice select shows: its options, groups and how each is worded. */
export interface RepliesVoiceView {
  /** A saved choice that no list holds yet (the voice list is loading); empty otherwise. */
  options: string[]
  groups: { label: string; options: string[] }[]
  label(id: string): string
  description(id: string): string | undefined
  /** The voice's plain name for announcements; unlike `label` it never carries the unavailable suffix. */
  nameFor(id: string | undefined): string
}

/** Builds the select's items from the prebuilt list (null while loading), the saved custom voices and the saved choice. */
export function repliesVoiceOptions(prebuilt: GeminiVoice[] | null, custom: CustomVoice[], selected: string | undefined): RepliesVoiceView {
  const prebuiltById = new Map((prebuilt ?? []).map((voice) => [voice.id, voice]))
  const customById = new Map(custom.map((voice) => [voice.id, voice]))
  const listed = selected !== undefined && (prebuiltById.has(selected) || customById.has(selected))
  return {
    options: selected !== undefined && !listed ? [selected] : [],
    groups: [
      { label: 'Prebuilt voices', options: [...prebuiltById.keys()] },
      { label: 'Custom voices', options: [...customById.keys()] }
    ],
    label: (id) => {
      const voice = customById.get(id)
      if (voice) return voice.status === 'unavailable' ? `${voice.displayName}${NO_LONGER_AVAILABLE}` : voice.displayName
      return prebuiltById.get(id)?.displayName ?? id
    },
    description: (id) => prebuiltById.get(id)?.descriptor ?? undefined,
    nameFor: (id) => (id === undefined ? 'Default voice' : (customById.get(id) ?? prebuiltById.get(id))?.displayName ?? id)
  }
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
