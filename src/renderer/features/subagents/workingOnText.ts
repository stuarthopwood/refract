import { heartbeatText } from './card/Heartbeat'
import type { SubAgentItem } from './viewModel'

export const STARTING_TEXT = 'Starting…'

/**
 * What a panel row says an agent is doing: same derivation as the chat card, summary-only input.
 * Running shows the live step; a failed one its last step (a summary carries no error text). Successful finishes fold into the
 * panel's "N finished" line, so a row never carries one; idle, parked, cancelled and exited agents have nothing to say.
 */
export function workingOnText(agent: Pick<SubAgentItem, 'status' | 'liveDetail' | 'subSteps'>): string | null {
  switch (agent.status) {
    case 'running':
      return heartbeatText(agent.liveDetail) ?? STARTING_TEXT
    case 'failed':
      return agent.subSteps?.at(-1)?.label.trim() || null
    default:
      return null
  }
}
