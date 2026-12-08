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

/** The countdown chip as a pure view: always words, never colour alone, so the text is the accessible name. A complete step's time taken is the Took line, not this chip. */
export function TimeChipView({ item, now }: { item: ChecklistItem; now: number }) {
  if (item.status === 'complete') return null
  const label = timeLabel(item, now)
  if (label === null) return null
  const title = timeTitle(item, now) ?? undefined
  const { Icon, className } = LOOK[timeState(item, now)] ?? CALM
  return (
    // `aria-description` carries the exact minutes as text, so they are not tooltip-only and the visible label is not read twice.
    <span data-slot="checklist-time-chip" title={title} aria-description={title} className={cn('inline-flex items-center gap-1 text-xs tabular-nums', className)}>
      <Icon aria-hidden className="size-4 shrink-0" />
      <span>{label}</span>
    </span>
  )
}

/** The row's time chip, read from the one shared clock. */
export function TimeChip({ item }: { item: ChecklistItem }) {
  const now = useChecklistClockStore((state) => state.now)
  return <TimeChipView item={item} now={now} />
}
