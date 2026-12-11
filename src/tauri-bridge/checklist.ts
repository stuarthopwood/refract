import type { Result } from '../shared/ipc'
import { IPC_CHECKLIST_EVENTS, IPC_CHECKLIST_REQUESTS } from '../shared/ipc-checklist'
import type { ChecklistAlarmPayload, ChecklistApi, ChecklistRevealPayload, ChecklistUpdatePayload } from '../shared/ipc-checklist'

export function checklistBridge(
  request: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>,
  on: <T>(channel: string, handler: (payload: T) => void) => () => void
): ChecklistApi {
  return {
    get: (sessionId) => request(IPC_CHECKLIST_REQUESTS.CHECKLIST_GET, sessionId),
    mutate: (sessionId, checklistId, baseRev, requestId, op) =>
      request(IPC_CHECKLIST_REQUESTS.CHECKLIST_MUTATE, sessionId, checklistId, baseRev, requestId, op),
    itemMessage: (sessionId, checklistId, itemId, baseRev, action, text) =>
      request(
        IPC_CHECKLIST_REQUESTS.CHECKLIST_ITEM_MESSAGE,
        sessionId,
        checklistId,
        itemId,
        baseRev,
        action,
        text
      ),
    runNow: (sessionId, checklistId, itemId, baseRev) =>
      request(IPC_CHECKLIST_REQUESTS.CHECKLIST_RUN_NOW, sessionId, checklistId, itemId, baseRev),
    snooze: (sessionId, checklistId, itemId, minutes) =>
      request(IPC_CHECKLIST_REQUESTS.CHECKLIST_SNOOZE, sessionId, checklistId, itemId, minutes),
    onUpdate: (handler) => on<ChecklistUpdatePayload>(IPC_CHECKLIST_EVENTS.CHECKLIST_UPDATE, handler),
    onAlarm: (handler) => on<ChecklistAlarmPayload>(IPC_CHECKLIST_EVENTS.CHECKLIST_ALARM, handler),
    onReveal: (handler) => on<ChecklistRevealPayload>(IPC_CHECKLIST_EVENTS.UI_REVEAL_CHECKLIST_ITEM, handler)
  }
}
