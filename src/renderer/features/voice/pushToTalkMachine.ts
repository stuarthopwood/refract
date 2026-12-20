export type PttState =
  | { kind: 'idle' }
  /** `confirmed` flips once the backend reports the recording, so a stale idle status cannot cancel a start still in flight. */
  | { kind: 'listening'; confirmed: boolean }
  | { kind: 'transcribing' }
  | { kind: 'error' }

export type BackendPhase = 'idle' | 'listening' | 'transcribing' | 'error'

export type PttEvent =
  | { type: 'chordDown' }
  /** Click mode: one press starts, the next stops, and the key release means nothing. */
  | { type: 'chordPress' }
  | { type: 'chordUp' }
  | { type: 'blur' }
  | { type: 'escape' }
  /** The mic button began a recording itself; there is no command, the caller already has the start in flight. */
  | { type: 'micStart' }
  | { type: 'statusChanged'; phase: BackendPhase }

/** What the caller must do to the backend for this step. */
export type PttCommand = 'start' | 'stop' | 'cancel' | null

export interface PttStep {
  state: PttState
  command: PttCommand
}

export const PTT_IDLE: PttState = { kind: 'idle' }

const stay = (state: PttState): PttStep => ({ state, command: null })

export function pttReduce(state: PttState, event: PttEvent): PttStep {
  switch (event.type) {
    case 'micStart':
      // The mic button's start is already in flight; tracking it lets Esc or a blur cancel it once the backend accepts.
      return state.kind === 'idle' || state.kind === 'error' ? { state: { kind: 'listening', confirmed: false }, command: null } : stay(state)
    case 'chordDown':
      // Held keys repeat and a second recording is refused app-wide, so only a resting state starts one.
      return state.kind === 'idle' || state.kind === 'error' ? { state: { kind: 'listening', confirmed: false }, command: 'start' } : stay(state)
    case 'chordPress':
      // A second press while the start is unconfirmed still stops: the caller holds the stop until the backend accepts the start.
      return pttReduce(state, { type: state.kind === 'listening' ? 'chordUp' : 'chordDown' })
    case 'chordUp':
      return state.kind === 'listening' ? { state: { kind: 'transcribing' }, command: 'stop' } : stay(state)
    case 'blur':
    case 'escape':
      return state.kind === 'listening' ? { state: PTT_IDLE, command: 'cancel' } : stay(state)
    case 'statusChanged':
      return stay(applyPhase(state, event.phase))
  }
}

function applyPhase(state: PttState, phase: BackendPhase): PttState {
  switch (phase) {
    case 'listening':
      return { kind: 'listening', confirmed: true }
    case 'transcribing':
      return { kind: 'transcribing' }
    case 'error':
      return { kind: 'error' }
    case 'idle':
      if (state.kind === 'listening' && !state.confirmed) return state
      // The error stays until the next key press so the composer keeps showing it.
      return state.kind === 'error' ? state : PTT_IDLE
  }
}
