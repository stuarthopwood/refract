// Goal and Prewalk channels (#1865). `ipc.ts` is at its line cap.

import type { Result, Unsubscribe } from './ipc'

export const IPC_GOAL_REQUESTS = {
  GOAL_CREATE: 'goal.create',
  GOAL_PAUSE: 'goal.pause',
  GOAL_RESUME: 'goal.resume',
  GOAL_DROP: 'goal.drop'
} as const

export const IPC_GOAL_EVENTS = {
  GOAL_UPDATE: 'goal:update',
  PREWALK_FAILED: 'prewalk:failed'
} as const

/** OMP's own goal states; Refract never invents one. `complete` is transient: OMP reports no goal right after. */
export type GoalStatus = 'active' | 'paused' | 'complete'

/** OMP's goal for a Session, as last reported by `get_state` or a `goal_updated` frame. */
export interface GoalView {
  status: GoalStatus
  objective: string
  tokensUsed: number
  tokenBudget: number | null
}

/** `goal: null` means OMP reports no goal. */
export interface GoalUpdatePayload {
  sessionId: string
  goal: GoalView | null
}

/** OMP's own reply text when a `/prewalk` neither armed nor disarmed it. */
export interface PrewalkFailedPayload {
  sessionId: string
  message: string
}

/** Why Goal is unavailable in Plan mode; the backend refuses with the same words (`PLAN_REFUSAL`). */
export const GOAL_PLAN_REFUSAL = 'Goal is not available in Plan mode. Switch to Interactive to use it.'

/**
 * A failed op answers OMP's `success:false` text as an error Result. A success reply carries no state:
 * the pill follows `onUpdate`, never the return value.
 */
export interface GoalApi {
  create(sessionId: string, objective: string, tokenBudget?: number): Promise<Result<unknown>>
  pause(sessionId: string): Promise<Result<unknown>>
  resume(sessionId: string): Promise<Result<unknown>>
  drop(sessionId: string): Promise<Result<unknown>>
  onUpdate(handler: (payload: GoalUpdatePayload) => void): Unsubscribe
  onPrewalkFailed(handler: (payload: PrewalkFailedPayload) => void): Unsubscribe
}

declare module './ipc' {
  interface RefractApi {
    goal: GoalApi
  }
}
