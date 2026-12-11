import { BellIcon, BellOffIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import type { ChecklistItem } from '../../../../shared/checklist'
import type { DrawerTrigger } from './row-drawers'
import { bellOf } from './time-box-input'

/** The bell as a Schedule drawer trigger: the glyph and the name both say whether the step alarms, never colour alone; the toggle itself lives in the drawer. */
export function AlarmBell({ item, trigger }: { item: ChecklistItem; trigger: DrawerTrigger }) {
  const on = bellOf(item).on
  const Icon = on ? BellIcon : BellOffIcon
  return (
    <IconButton
      id={trigger.id}
      data-slot="checklist-alarm-bell"
      label={`${on ? 'Bell on' : 'Bell off'}, schedule for ${item.text}`}
      aria-expanded={trigger.expanded}
      aria-controls={trigger.controls}
      className={on ? 'text-foreground' : 'text-muted-foreground'}
      onClick={trigger.onOpen}
    >
      <Icon aria-hidden className="size-4" />
    </IconButton>
  )
}
