import { BellIcon, BellOffIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import type { ChecklistItem } from '../../../../shared/checklist'
import { bellOf, toggledAlarm } from './time-box-input'

interface AlarmBellViewProps {
  item: ChecklistItem
  /** A save for this step is in flight; the store ignores a second press until it lands. */
  pending: boolean
  onToggle: () => void
}

/** The bell toggle as a pure view: the pressed state and the glyph both say whether the step alarms, never colour alone. */
export function AlarmBellView({ item, pending, onToggle }: AlarmBellViewProps) {
  const on = bellOf(item).on
  const Icon = on ? BellIcon : BellOffIcon
  return (
    <IconButton
      data-slot="checklist-alarm-bell"
      label={`Bell for ${item.text}`}
      aria-pressed={on}
      // `aria-disabled`, never `disabled`: focus must stay on the bell while the save lands.
      aria-disabled={pending}
      aria-busy={pending || undefined}
      className={on ? 'text-foreground' : 'text-muted-foreground'}
      onClick={onToggle}
    >
      <Icon aria-hidden className="size-4" />
    </IconButton>
  )
}

/** The row's bell: toggles `alarm.on` through the store, keeping the warning time the form set. */
export function AlarmBell({ sessionId, item }: { sessionId: string; item: ChecklistItem }) {
  const pending = useChecklistStore((state) => selectSessionChecklist(state, sessionId).pending[item.id] === true)
  return <AlarmBellView item={item} pending={pending} onToggle={() => void useChecklistStore.getState().setAlarm(sessionId, item.id, toggledAlarm(item))} />
}
