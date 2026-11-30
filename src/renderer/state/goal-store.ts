import { create } from 'zustand'
import type { GoalView } from '../../shared/ipc-goal'

/**
 * OMP's last word on each Session's goal (#1865). A missing entry means OMP has not spoken yet (`unknown`);
 * `null` means it said there is no goal. Nothing here is persisted: OMP restores a paused goal on relaunch.
 */
interface GoalStore {
  bySession: Record<string, GoalView | null>
  apply(sessionId: string, goal: GoalView | null): void
}

export const useGoalStore = create<GoalStore>((set, get) => ({
  bySession: {},
  apply: (sessionId, goal) => set({ bySession: { ...get().bySession, [sessionId]: goal } })
}))

/** The goal the pill shows; a `complete` goal is already over, so it reads as none. */
export function liveGoal(goal: GoalView | null | undefined): GoalView | null {
  return goal && goal.status !== 'complete' ? goal : null
}
