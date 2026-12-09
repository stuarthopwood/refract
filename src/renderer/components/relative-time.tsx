import * as React from 'react'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { OUTSET_FOCUS_OUTLINE_CLASS } from '@/components/ui/focus-classes'
import { formatRelativeTime, formatRelativeTimeShort } from '@/features/sessions/sessionDisplay'

const FULL_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZoneName: 'short'
})

// "23 Oct 2026, 11:06 BST" in the user's local time zone.
export function formatFullDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return FULL_FORMAT.format(date)
}

// A relative time as a `<time datetime>` with the full local date and time in a shared Tooltip, on hover and
// keyboard focus; the visible text stays the accessible name (WCAG 2.5.3). `focusable={false}` renders a plain
// `<time>` for use inside another interactive element, whose caller describes the full date itself;
// `nativeTitle={false}` also drops the native `title` when the caller shows the date in its own tooltip.
// `short` shows the Session row's terse form ("5m", "2d") instead of "5 minutes ago".
export function RelativeTime({
  value,
  className,
  focusable = true,
  nativeTitle = true,
  short = false
}: {
  value: string
  className?: string
  focusable?: boolean
  nativeTitle?: boolean
  short?: boolean
}) {
  const text = short ? formatRelativeTimeShort(value) : formatRelativeTime(value)
  if (!focusable) {
    return (
      <time dateTime={value} title={nativeTitle ? formatFullDateTime(value) : undefined} className={className}>
        {text}
      </time>
    )
  }
  const full = formatFullDateTime(value)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <time
          dateTime={value}
          tabIndex={0}
          className={cn('rounded-sm', OUTSET_FOCUS_OUTLINE_CLASS, className)}
        >
          {text}
        </time>
      </TooltipTrigger>
      <TooltipContent>{full}</TooltipContent>
    </Tooltip>
  )
}
