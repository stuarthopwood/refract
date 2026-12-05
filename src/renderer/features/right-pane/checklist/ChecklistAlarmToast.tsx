import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { ChecklistAlarmPayload, SnoozeMinutes } from '../../../../shared/ipc-checklist'

/** One toast per step: a newer alarm for the same step replaces the old toast instead of stacking. */
export function alarmToastId(sessionId: string, itemId: string): string {
  return `checklist-alarm:${sessionId}:${itemId}`
}

/** The words an alarm leads with; the warning and the due alarm differ in text, never in colour alone. */
export function alarmHeadline({ kind, text }: Pick<ChecklistAlarmPayload, 'kind' | 'text'>): string {
  return kind === 'warning' ? `Due soon: ${text}` : `Due now: ${text}`
}

interface ChecklistAlarmToastViewProps {
  payload: ChecklistAlarmPayload
  onSnooze: (minutes: SnoozeMinutes) => void
  onOpen: () => void
}

/** The toast body as a pure view, so each button is testable without sonner. */
export function ChecklistAlarmToastView({ payload, onSnooze, onOpen }: ChecklistAlarmToastViewProps) {
  const headlineId = `${alarmToastId(payload.sessionId, payload.itemId)}:headline`
  return (
    <div
      data-slot="checklist-alarm-toast"
      role="group"
      aria-labelledby={headlineId}
      className="flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2 rounded-lg border border-border bg-popover p-3 text-sm text-popover-foreground shadow-lg"
    >
      <p id={headlineId} className="font-medium wrap-break-word">
        {alarmHeadline(payload)}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => onSnooze(5)}>
          Snooze 5 min
        </Button>
        <Button variant="outline" onClick={() => onSnooze(15)}>
          Snooze 15 min
        </Button>
        <Button onClick={onOpen}>Open</Button>
      </div>
    </div>
  )
}

/**
 * Shows the alarm until it is answered. It never times out, so a toast raised while the window was minimised is
 * still there on restore; sonner's own polite region reads it.
 */
export function showChecklistAlarmToast(payload: ChecklistAlarmPayload, onSnooze: (minutes: SnoozeMinutes) => void, onOpen: () => void): void {
  const id = alarmToastId(payload.sessionId, payload.itemId)
  toast.custom(
    () => <ChecklistAlarmToastView payload={payload} onSnooze={onSnooze} onOpen={onOpen} />,
    { id, duration: Infinity }
  )
}
