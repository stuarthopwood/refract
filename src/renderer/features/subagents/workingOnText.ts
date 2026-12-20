import { heartbeatText } from './card/Heartbeat'
import type { SubAgentItem } from './viewModel'

export const STARTING_TEXT = 'Starting…'

/**
 * What a panel row says an agent is doing, from the chat card's own derivation so the two surfaces cannot disagree.
 * Running shows the live step; a finished agent its outcome; a failed one its last step (a summary carries no error text).
 * Idle, parked, cancelled and exited agents have nothing to say.
 */
export function workingOnText(agent: Pick<SubAgentItem, 'status' | 'liveDetail' | 'whatItDid' | 'subSteps'>): string | null {
  switch (agent.status) {
    case 'running':
      return heartbeatText(agent.liveDetail) ?? STARTING_TEXT
    case 'finished':
      return agent.whatItDid?.trim() || null
    case 'failed':
      return agent.subSteps?.at(-1)?.label.trim() || null
    default:
      return null
  }
}
