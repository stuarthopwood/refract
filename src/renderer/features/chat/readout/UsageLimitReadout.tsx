// Issue #521 (spec 001 FR-540): `get_state.usageLimit` as a read-only chip beside the context usage chip.
// OMP reports it only for a Claude subscription, so absence is the normal case and renders nothing.
import { TriangleAlertIcon } from 'lucide-react'
import { EMPTY_READOUT_ENTRY, useReadoutStore } from '@/state'
import type { UsageLimit } from '../../../../shared/usageLimit'
import { ReadoutItem } from './ReadoutItem'

const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString()

/** OMP stage names are snake_case identifiers; people read "wrap-up" and "low priority". */
export function usageLimitStageLabel(stage: string): string {
  return stage === 'wrap_up' ? 'wrap-up' : stage.replaceAll('_', ' ')
}

/** Today's reset is a bare time; a later one carries its date so "3:00 PM" is never read as today. */
export function usageLimitResetText(resetsAtSec: number, now: Date = new Date()): string {
  const at = new Date(resetsAtSec * 1000)
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return sameDay(at, now) ? time : `${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${time}`
}

export function usageLimitText(limit: UsageLimit, now: Date = new Date()): string {
  const left = limit.allowanceLeftPercent === undefined ? '' : `, ${Math.round(limit.allowanceLeftPercent)}% left`
  return `Usage limit: ${usageLimitStageLabel(limit.stage)}${left}, resets at ${usageLimitResetText(limit.resetsAtSec, now)}`
}

export function UsageLimitReadout({ sessionId }: { sessionId: string }) {
  const limit = useReadoutStore((s) => (s.bySession[sessionId] ?? EMPTY_READOUT_ENTRY).readout.usageLimit ?? null)
  if (limit === null) return null
  const text = usageLimitText(limit)
  return (
    <ReadoutItem icon={TriangleAlertIcon} accessibleName={text}>
      <span aria-hidden>{text}</span>
    </ReadoutItem>
  )
}
