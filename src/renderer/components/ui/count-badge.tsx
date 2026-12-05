// A small count pill pinned to the top-right corner of its (relatively positioned) parent, such
// as an icon-rail button (spec 024 FR-010). Over 9 reads "9+". The parent's accessible name must
// carry the count, so the pill itself is aria-hidden.
import { cn } from '@/lib/utils'

export type CountBadgeTone = 'accent' | 'neutral' | 'danger'

/** `danger` is the red fill for something past its time (an overdue Checklist step); the count in the accessible name carries the meaning, never the colour alone. */
const TONE_CLASS: Record<CountBadgeTone, string> = {
  accent: 'border-transparent bg-primary text-primary-foreground',
  neutral: 'border-border bg-muted text-foreground',
  danger: 'border-transparent bg-destructive text-destructive-foreground'
}

interface CountBadgeProps {
  value: number
  tone?: CountBadgeTone
  className?: string
}

export function CountBadge({ value, tone = 'neutral', className }: CountBadgeProps) {
  return (
    <span
      aria-hidden
      className={cn(
        'pointer-events-none absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full border px-1 text-xs leading-none font-medium tabular-nums forced-colors:border-[CanvasText]',
        TONE_CLASS[tone],
        className
      )}
    >
      {value > 9 ? '9+' : value}
    </span>
  )
}
