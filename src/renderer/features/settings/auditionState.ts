export interface AuditionState {
  playing: boolean
  /** Speech was heard since the sample started; only then can its end mean the sample finished. */
  sawSpeaking: boolean
  announcement: string
}

export const IDLE_AUDITION: AuditionState = { playing: false, sawSpeaking: false, announcement: '' }

export type AuditionEvent = { type: 'started'; voiceName: string } | { type: 'speaking'; speaking: boolean } | { type: 'stopped' }

/** The audition button's state and the text its live region announces. */
export function auditionReducer(state: AuditionState, event: AuditionEvent): AuditionState {
  switch (event.type) {
    case 'started':
      return { playing: true, sawSpeaking: false, announcement: `Playing sample of ${event.voiceName}` }
    case 'speaking':
      if (!state.playing) return state
      if (event.speaking) return state.sawSpeaking ? state : { ...state, sawSpeaking: true }
      return state.sawSpeaking ? { playing: false, sawSpeaking: false, announcement: 'Sample finished' } : state
    case 'stopped':
      return state.playing ? { playing: false, sawSpeaking: false, announcement: 'Stopped' } : state
  }
}
