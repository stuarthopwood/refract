import type { ChecklistItem } from '../../../../shared/checklist'
import { timeLabel } from './time-box'

/** The completed row's "Took N min" line: nothing unless the step was started and then completed. */
export function TookLine({ item }: { item: ChecklistItem }) {
  if (item.status !== 'complete') return null
  // A complete step's label ignores `now`, so no clock subscription is needed.
  const label = timeLabel(item, 0)
  if (label === null) return null
  return (
    <span data-slot="checklist-took-line" className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
      {label}
    </span>
  )
}
