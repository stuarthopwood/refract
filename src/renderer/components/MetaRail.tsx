// One muted metadata line of up to three parts in a single flex row, joined by a dot that shows only between parts that
// are present. The text gives way first (a very high shrink factor, and the dot after it goes with it), so the counts
// never overlap the branch; the trailing slot, when text leads it, takes at most 45% of the line.
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { TruncatedText } from './TruncatedText'

interface MetaRailProps {
  /** The shrinking segment, such as a persona and role. */
  text?: string | null
  /** The segment that never clips, such as "2 subagents · 1 lane". */
  counts?: string | null
  /** A decorative icon before the counts; it shows only while counts do, and the accessible text stays the counts. */
  countsIcon?: ReactNode
  /** What follows the dot, such as the branch; it truncates itself. */
  trailing?: ReactNode
  /** Set on the counts when present, otherwise on the text, so a test or probe reads that part. */
  testId?: string
  /** Layout and colour from the row: indent and muted foreground. */
  className?: string
}

/** The one-line rail: shrinking text, then non-shrinking counts, then a truncating trailing slot. */
export function MetaRail({ text, counts, countsIcon, trailing, testId, className }: MetaRailProps) {
  const hasText = Boolean(text)
  const hasCounts = Boolean(counts)
  const hasTrailing = Boolean(trailing)
  if (!hasText && !hasCounts && !hasTrailing) return null
  const dotClass = 'shrink-0 px-1'
  return (
    <span className={cn('flex min-w-0 items-baseline text-xs', className)}>
      {text && (
        <span data-testid={hasCounts ? undefined : testId} className="flex min-w-0 shrink-[999] items-baseline overflow-hidden tabular-nums">
          <TruncatedText tooltip={text}>{text}</TruncatedText>
          {(hasCounts || hasTrailing) && (
            <span aria-hidden className={dotClass}>
              ·
            </span>
          )}
        </span>
      )}
      {hasCounts && (
        <span data-testid={testId} className="shrink-0 whitespace-nowrap tabular-nums">
          {countsIcon && (
            <span aria-hidden className="mr-1 inline-block size-3 shrink-0 align-[-0.125em] [&>svg]:size-3">
              {countsIcon}
            </span>
          )}
          {counts}
        </span>
      )}
      {hasCounts && hasTrailing && (
        <span aria-hidden className={dotClass}>
          ·
        </span>
      )}
      {hasTrailing && <span className={cn('min-w-0 truncate', hasText && 'max-w-[45%]')}>{trailing}</span>}
    </span>
  )
}
