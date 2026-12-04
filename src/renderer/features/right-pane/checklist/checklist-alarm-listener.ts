import { showInChecklist } from '@/features/chat/checklistItemActions'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { useRightPaneStore } from '@/state/right-pane-store'
import { toast } from 'sonner'
import type { ChecklistAlarmPayload, ChecklistRevealPayload, SnoozeMinutes } from '../../../../shared/ipc-checklist'
import { alarmToastId, showChecklistAlarmToast } from './ChecklistAlarmToast'

interface OpenAlarm {
  sessionId: string
  checklistId: string
  itemId: string
}

/** True once the step can no longer alarm: it is gone, complete, or its box or bell was cleared (FR-651). */
function isAnswered(alarm: OpenAlarm): boolean {
  const held = selectSessionChecklist(useChecklistStore.getState(), alarm.sessionId).checklist
  // Not loaded here (another Session's checklist, or a newer one) says nothing about this step.
  if (held === null || held.id !== alarm.checklistId) return false
  const item = held.items.find((candidate) => candidate.id === alarm.itemId)
  return item === undefined || item.status === 'complete' || item.timeBox === undefined || item.alarm?.on === false
}

/** The OS notification was clicked: the Session is already switched, so open the panel and reveal the step. */
async function revealFromNotification({ sessionId, itemId }: ChecklistRevealPayload): Promise<void> {
  useRightPaneStore.getState().openPanel('checklist', { focus: false })
  if (selectSessionChecklist(useChecklistStore.getState(), sessionId).checklist === null) await useChecklistStore.getState().hydrate(sessionId)
  const held = selectSessionChecklist(useChecklistStore.getState(), sessionId).checklist
  if (held !== null) useChecklistStore.getState().requestReveal({ sessionId, checklistId: held.id, itemId })
}

/** Raises a toast for each `checklist:alarm`, answers the OS notification click, and drops toasts the step no longer needs. Returns the disposer. */
export function initChecklistAlarmListener(): () => void {
  const open = new Map<string, OpenAlarm>()
  const close = (id: string): void => {
    open.delete(id)
    toast.dismiss(id)
  }

  const stopAlarm = window.refract.checklist.onAlarm((payload: ChecklistAlarmPayload) => {
    const { sessionId, checklistId, itemId } = payload
    const id = alarmToastId(sessionId, itemId)
    open.set(id, { sessionId, checklistId, itemId })
    const snooze = (minutes: SnoozeMinutes): void => {
      void useChecklistStore
        .getState()
        .snooze(sessionId, itemId, minutes)
        .then((ok) => {
          if (ok) close(id)
        })
    }
    showChecklistAlarmToast(payload, snooze, () => {
      showInChecklist(sessionId, checklistId, itemId)
      close(id)
    })
  })

  const stopReveal = window.refract.checklist.onReveal((payload) => {
    void revealFromNotification(payload)
    close(alarmToastId(payload.sessionId, payload.itemId))
  })

  const stopStore = useChecklistStore.subscribe(() => {
    for (const [id, alarm] of open) if (isAnswered(alarm)) close(id)
  })

  return () => {
    stopAlarm()
    stopReveal()
    stopStore()
  }
}
