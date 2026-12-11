import type { NodeState } from '@/components/NodeStatusIcon'
import type { ChecklistItem } from '../../../../shared/checklist'
import { isWaiting } from './checklist-dependencies'
import { derivePresentation } from './item-controls'

/** The Graph's one state for a step; the order matters, so a blocked step that is also in progress reads blocked. */
export function graphNodeState(item: ChecklistItem, agentRunning: boolean): NodeState {
  if (item.status === 'complete') return 'complete'
  if (item.status === 'blocked' || isWaiting(item)) return 'blocked'
  if (derivePresentation(item) === 'awaiting_input') return 'awaiting_you'
  if (item.status === 'in_progress') return agentRunning ? 'agent_working' : 'in_progress'
  return 'open'
}
