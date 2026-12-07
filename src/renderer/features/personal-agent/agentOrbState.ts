import type { SessionStatus } from '../../../shared/model'

export type AgentOrbState = 'idle' | 'thinking' | 'working' | 'waiting' | 'error'

export interface AgentOrbInput {
  status: SessionStatus
  /** The latest transcript item is a thinking item. */
  thinking: boolean
  /** The latest transcript item is a turn error: the source `TurnErrorRow` shows (#2061, FR-235). */
  turnError: boolean
}

/** A stopped agent runs nothing, so it reads idle whatever its transcript ends with; a live turn outranks a stale error, which the next item supersedes anyway. */
export function agentOrbState({ status, thinking, turnError }: AgentOrbInput): AgentOrbState {
  if (status === 'stopped') return 'idle'
  if (status === 'needs-you') return 'waiting'
  if (status === 'working') return thinking ? 'thinking' : 'working'
  return turnError ? 'error' : 'idle'
}

/** True while a turn runs, the only time the orb moves. */
export function agentOrbAnimates(state: AgentOrbState): boolean {
  return state === 'thinking' || state === 'working'
}
