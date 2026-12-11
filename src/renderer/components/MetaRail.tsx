// One muted metadata line of up to three parts, joined by a dot that shows only between parts that are present. The
// text shrinks with an ellipsis (its tooltip carries the whole value); the counts never shrink, so a narrow pane cuts
// the text first; the trailing slot, when text leads it, takes at most 45% of the line.
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { TruncatedText } from './TruncatedText'

interface MetaRailProps {
  /** The shrinking segment, such as a persona and role. */
  text?: string | null
  /** The segment that never clips, such as "2 subagents · 1 lane". */
  counts?: string | null
  /** What follows the dot, such as the branch; it truncates itself. */
  trailing?: ReactNode
  /** Set on the text and counts together, without the trailing slot. */
  testId?: string
  /** Layout and colour from the row: indent and muted foreground. */
  className?: string
}

export function MetaRail({ text, counts, trailing, testId, className }: MetaRailProps) {
  const hasText = Boolean(text)
  const hasCounts = Boolean(counts)
  const hasLead = hasText || hasCounts
  const hasTrailing = Boolean(trailing)
  if (!hasLead && !hasTrailing) return null
  const dot = (
    <span aria-hidden className="shrink-0">
      ·
    </span>
  )
  return (
    <span className={cn('flex min-w-0 items-baseline gap-1 text-xs', className)}>
      {hasLead && (
        <span data-testid={testId} className={cn('flex items-baseline gap-1', hasText ? 'min-w-0' : 'shrink-0')}>
          {text ? <TruncatedText tooltip={text}>{text}</TruncatedText> : null}
          {hasText && hasCounts && dot}
          {hasCounts && <span className="shrink-0 whitespace-nowrap tabular-nums">{counts}</span>}
        </span>
      )}
      {hasLead && hasTrailing && dot}
      {hasTrailing && <span className={cn('truncate', hasText ? 'max-w-[45%] flex-none' : 'min-w-0')}>{trailing}</span>}
    </span>
  )
}
