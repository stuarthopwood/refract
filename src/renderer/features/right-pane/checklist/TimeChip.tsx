import { CircleAlertIcon, ClockIcon, TriangleAlertIcon, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useChecklistClockStore } from '@/state/checklist-clock'
import type { ChecklistItem } from '../../../../shared/checklist'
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

/** The countdown chip as a pure view: always words, never colour alone, so the text is the accessible name. A complete step's time taken is the Took line, not this chip. */
export function TimeChipView({ item, now }: { item: ChecklistItem; now: number }) {
  const label = timeLabel(item, now)
  if (item.status === 'complete' || label === null) return null
  const title = timeTitle(item, now) ?? undefined
  // Only an abbreviated label ("2d 8h", "1h 35m") hides the exact figure; a plain "4 min left" already says it, so it is not read twice.
  const exactMinutes = title !== undefined && !label.split(' ').includes(title.split(' ')[0] ?? '') ? title : undefined
  const { Icon, className } = LOOK[timeState(item, now)] ?? CALM
  return (
    // The exact minutes are sr-only text: `aria-description` is unreliable on a role-less span, and the tooltip alone would hide them from screen readers.
    <span data-slot="checklist-time-chip" title={title} className={cn('inline-flex items-center gap-1 whitespace-nowrap text-xs tabular-nums', className)}>
      <Icon aria-hidden className="size-4 shrink-0" />
      <span>{label}</span>
      {exactMinutes !== undefined && <span className="sr-only">{`, ${exactMinutes}`}</span>}
    </span>
  )
}

/** The row's time chip, read from the one shared clock. */
export function TimeChip({ item }: { item: ChecklistItem }) {
  const now = useChecklistClockStore((state) => state.now)
  return <TimeChipView item={item} now={now} />
}
