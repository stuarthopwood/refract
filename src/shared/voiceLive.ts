// Live additions kept out of model.ts, which is at its file-size cap.

/** A spoken Live turn from the voice-turn store, never from the OMP session file. */
export interface VoiceTurnItem {
  kind: 'voice-user' | 'voice-agent'
  id: string
  text: string
  at: number
}

declare module './model' {
  interface Settings {
    /** The Gemini Live voice name; absent reads as Orus. */
    voiceLiveVoice?: string
  }
}
