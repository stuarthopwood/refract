// Live additions kept out of model.ts, which is at its file-size cap.

export type VoiceTurnKind = 'voice-user' | 'voice-agent'

const VOICE_TURN_ID_PREFIX = { 'voice-user': 'voice-user:', 'voice-agent': 'voice-agent:' } as const satisfies Record<VoiceTurnKind, string>

/** A spoken turn rides the transcript as a notice whose id names the speaker; the prefix keeps it clear of every OMP item id. */
export function voiceTurnItemId(kind: VoiceTurnKind, turnId: string): string {
  return `${VOICE_TURN_ID_PREFIX[kind]}${turnId}`
}

/** The speaker of a spoken-turn notice id, or null for any other item. */
export function voiceTurnKindOf(itemId: string): VoiceTurnKind | null {
  if (itemId.startsWith(VOICE_TURN_ID_PREFIX['voice-user'])) return 'voice-user'
  return itemId.startsWith(VOICE_TURN_ID_PREFIX['voice-agent']) ? 'voice-agent' : null
}

declare module './model' {
  interface Settings {
    /** The one Gemini voice for Live, Spoken replies and Play sample: a prebuilt name or a stored custom voice id; absent reads as Orus. */
    voiceLiveVoice?: string
    /** The prebuilt voice Live uses while the main voice is custom; absent reads as Orus. */
    voiceLiveFallbackVoice?: string
  }
}
