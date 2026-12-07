import type { Result } from '../shared/ipc'
import { IPC_GOAL_EVENTS, IPC_GOAL_REQUESTS } from '../shared/ipc-goal'
import type { GoalApi, GoalUpdatePayload, PrewalkFailedPayload } from '../shared/ipc-goal'

export function goalBridge(
  request: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>,
  on: <T>(channel: string, handler: (payload: T) => void) => () => void
): GoalApi {
  return {
    create: (sessionId, objective, tokenBudget) =>
      request(IPC_GOAL_REQUESTS.GOAL_CREATE, sessionId, objective, ...(tokenBudget === undefined ? [] : [tokenBudget])),
    pause: (sessionId) => request(IPC_GOAL_REQUESTS.GOAL_PAUSE, sessionId),
    resume: (sessionId) => request(IPC_GOAL_REQUESTS.GOAL_RESUME, sessionId),
    drop: (sessionId) => request(IPC_GOAL_REQUESTS.GOAL_DROP, sessionId),
    onUpdate: (handler) => on<GoalUpdatePayload>(IPC_GOAL_EVENTS.GOAL_UPDATE, handler),
    onPrewalkFailed: (handler) => on<PrewalkFailedPayload>(IPC_GOAL_EVENTS.PREWALK_FAILED, handler)
  }
}
