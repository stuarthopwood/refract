import { BotIcon, CircleAlertIcon, CircleCheckIcon, CircleDotIcon, CircleIcon, UserRoundIcon, type LucideProps } from 'lucide-react'
import type { ComponentType } from 'react'
import { cn } from '@/lib/utils'

/** Where a checklist step stands, as the Graph and its cards show it; the feature decides which one a step is in. */
export type NodeState = 'complete' | 'blocked' | 'awaiting_you' | 'agent_working' | 'in_progress' | 'open'

interface NodeStateLook {
  Icon: ComponentType<LucideProps>
  className: string
  word: string
}

/** A complete step's icon and colour: the one place the circle-check rule lives, shared by the Graph, step cards and the checklist row's tick. */
export const COMPLETE_LOOK = { Icon: CircleCheckIcon, className: 'text-severity-success' }

// Every state has its own shape, so colour is never the only difference.
const LOOK: Record<NodeState, NodeStateLook> = {
  complete: { ...COMPLETE_LOOK, word: 'Complete' },
  blocked: { Icon: CircleAlertIcon, className: 'text-severity-warning', word: 'Blocked' },
  awaiting_you: { Icon: UserRoundIcon, className: 'text-accent-text', word: 'Waiting on you' },
  agent_working: { Icon: BotIcon, className: 'text-state-working', word: 'Agent working' },
  in_progress: { Icon: CircleDotIcon, className: 'text-foreground', word: 'In progress' },
  open: { Icon: CircleIcon, className: 'text-muted-foreground', word: 'Open' }
}

/** The word for a state, the one source of the tooltip and the accessible name. */
export const nodeStateWord = (state: NodeState): string => LOOK[state].word

interface NodeStatusIconProps {
  state: NodeState
  className?: string
  /** True when the caller already says the word (a node's accessible name), so it is not read twice. */
  decorative?: boolean
  /** Keeps the shape but draws it in the muted text colour, for a step the graph has stepped back. */
  muted?: boolean
}

/** A step's state as an icon with its own shape and colour token, and the word for assistive tech unless the caller says it. */
export function NodeStatusIcon({ state, className, decorative = false, muted = false }: NodeStatusIconProps) {
  const { Icon, className: colour, word } = LOOK[state]
  return (
    <span data-slot="node-status-icon" data-state={state} className="inline-flex shrink-0">
      <Icon aria-hidden className={cn('size-3', muted ? 'text-muted-foreground' : colour, className)} />
      {!decorative && <span className="sr-only">{word}</span>}
    </span>
  )
}
