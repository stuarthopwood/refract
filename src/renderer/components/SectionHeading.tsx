import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** The accessible name of a counted heading: "Projects, 3". */
export function sectionHeadingName(label: string, count: number): string {
  return `${label}, ${count}`
}

/** A real heading for the group below it, styled as the list's quiet section label; an optional `count` follows the label as a muted number. */
export function SectionHeading({ children, count, className }: { children: ReactNode; count?: number; className?: string }) {
  const label = typeof children === 'string' ? children : null
  return (
    <h2
      aria-label={count !== undefined && label !== null ? sectionHeadingName(label, count) : undefined}
      className={cn('px-2 text-xs font-medium text-muted-foreground', count !== undefined && 'flex min-w-0 items-baseline gap-1', className)}
    >
      {count === undefined ? children : <span className="truncate">{children}</span>}
      {count !== undefined && <span className="shrink-0 tabular-nums">{count}</span>}
    </h2>
  )
}
