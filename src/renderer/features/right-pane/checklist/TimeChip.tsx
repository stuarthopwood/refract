import { CalendarClockIcon, CalendarPlusIcon, CircleAlertIcon, CircleCheckIcon, ClockIcon, TriangleAlertIcon, type LucideIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useChecklistClockStore } from '@/state/checklist-clock'
import type { ChecklistItem } from '../../../../shared/checklist'
import type { DrawerTrigger } from './row-drawers'
import { autoRunChip, type AutoRunChip as AutoRunChipData } from './checklist-status'
import { timeLabel, timeState, timeTitle, type TimeState } from './time-box'

const LOOK: Partial<Record<TimeState, { Icon: LucideIcon; className: string }>> = {
  warning: { Icon: TriangleAlertIcon, className: 'text-severity-warning' },
  overdue: { Icon: CircleAlertIcon, className: 'text-severity-error' }
}
const CALM = { Icon: ClockIcon, className: 'text-muted-foreground' }

/** Whether the chip has anything to say at `now`; the row reads this to decide if the chip already says "in progress". */
export function showsTimeChip(item: ChecklistItem, now: number): boolean {
  return item.status !== 'complete' && timeLabel(item, now) !== null
}

/** The countdown chip as a pure view: always words, never colour alone, so the text is the accessible name. It is also the Schedule drawer's trigger. A complete step's time taken is the Took line, not this chip. */
export function TimeChipView({ item, now, trigger }: { item: ChecklistItem; now: number; trigger: DrawerTrigger }) {
  const label = timeLabel(item, now)
  if (item.status === 'complete' || label === null) return null
  const title = timeTitle(item, now) ?? undefined
  // Only an abbreviated label ("2d 8h", "1h 35m") hides the exact figure; a plain "4 min left" already says it, so it is not read twice.
  const exactMinutes = title !== undefined && !label.split(' ').includes(title.split(' ')[0] ?? '') ? title : undefined
  const { Icon, className } = LOOK[timeState(item, now)] ?? CALM
  return (
    <Button
      id={trigger.id}
      type="button"
      variant="ghost"
      size="xs-compact"
      data-slot="checklist-time-chip"
      title={title}
      aria-expanded={trigger.expanded}
      aria-controls={trigger.controls}
      className={cn('whitespace-nowrap tabular-nums', className)}
      onClick={trigger.onOpen}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      <span>{label}</span>
      {/* The exact minutes and the target are sr-only text: `aria-description` is unreliable, and the tooltip alone would hide them from screen readers. */}
      {exactMinutes !== undefined && <span className="sr-only">{`, ${exactMinutes}`}</span>}
      <span className="sr-only">{`, schedule for ${item.text}`}</span>
    </Button>
  )
}

/** The row's time chip, read from the one shared clock. */
export function TimeChip({ item, trigger }: { item: ChecklistItem; trigger: DrawerTrigger }) {
  const now = useChecklistClockStore((state) => state.now)
  return <TimeChipView item={item} now={now} trigger={trigger} />
}

/** The row's way into the Schedule drawer while the step has no time box, so there is no chip or bell to open it from. */
export function ScheduleButton({ item, trigger }: { item: ChecklistItem; trigger: DrawerTrigger }) {
  return (
    <IconButton id={trigger.id} variant="ghost-muted" size="icon-xs" label={`Schedule for ${item.text}`} aria-expanded={trigger.expanded} aria-controls={trigger.controls} onClick={trigger.onOpen}>
      <CalendarPlusIcon aria-hidden />
    </IconButton>
  )
}

const RUN_LOOK: Record<AutoRunChipData['state'], { Icon: LucideIcon; className: string }> = {
  armed: { Icon: CalendarClockIcon, className: 'text-muted-foreground' },
  ran: { Icon: CircleCheckIcon, className: 'text-muted-foreground' },
  missed: { Icon: TriangleAlertIcon, className: 'text-severity-warning' }
}

/** The scheduled run's state in words and an icon, never colour alone; it does not animate. */
export function AutoRunChipView({ chip }: { chip: AutoRunChipData | null }) {
  if (chip === null) return null
  const { Icon, className } = RUN_LOOK[chip.state]
  return (
    <span data-slot="checklist-run-chip" data-run-state={chip.state} className={cn('inline-flex items-center gap-1 text-xs', className)}>
      <Icon aria-hidden className="size-4 shrink-0" />
      <span>{chip.text}</span>
    </span>
  )
}

/** The row's run chip, read from the one shared clock so an armed run turns missed without waiting for a snapshot. */
export function AutoRunChip({ item }: { item: ChecklistItem }) {
  const now = useChecklistClockStore((state) => state.now)
  return <AutoRunChipView chip={autoRunChip(item, now)} />
}
