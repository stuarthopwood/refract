import { TargetIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { liveGoal, useGoalStore } from '@/state/goal-store'
import type { GoalView } from '../../../shared/ipc-goal'

// The visible word is the status OMP reported, so a paused goal never reads as running.
export function goalLabel(goal: GoalView): string {
  return goal.status === 'paused' ? 'Goal paused' : 'Goal'
}

/** The part the row's accessible name carries; the compact marker is decorative because of it. */
export function goalAccessiblePart(goal: GoalView | null | undefined): string | null {
  const live = liveGoal(goal)
  return live ? goalLabel(live).toLowerCase() : null
}

/** The live goal for one Session: the marker and the row's accessible name both read through this. */
export function useSessionGoal(sessionId: string): GoalView | null {
  return liveGoal(useGoalStore((s) => s.bySession[sessionId]))
}

export function GoalMarker({ sessionId, compact = false }: { sessionId: string; compact?: boolean }) {
  return <GoalMarkerView goal={useSessionGoal(sessionId)} compact={compact} />
}

// Split from the store read because a static server render only sees the store's initial state.
// Same two shapes as HiddenMarker: a chip by default, a plain muted label for the dense sidebar row.
export function GoalMarkerView({ goal, compact = false }: { goal: GoalView | null; compact?: boolean }) {
  if (!goal) return null
  if (compact) {
    return (
      <span aria-hidden className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
        <TargetIcon className="size-4" />
        {goalLabel(goal)}
      </span>
    )
  }
  return (
    <Badge variant="secondary" className="shrink-0">
      <TargetIcon aria-hidden className="size-4" />
      {goalLabel(goal)}
    </Badge>
  )
}
