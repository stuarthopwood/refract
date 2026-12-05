import type { CSSProperties, ReactNode } from 'react'
import { SplitIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { parallelGroupName } from '@/lib/dependency-order'

interface ParallelBracketProps {
  /** The ids of the steps that can run together, in display order; they make up the group's accessible name. */
  ids: readonly string[]
  children: ReactNode
  /** Wrap the children in an `ol`, so list rows stay a real list inside the group; leave off for anything else. */
  list?: boolean
  /** The graph draws the box around its nodes and says the words once under the drawing instead. */
  showLabel?: boolean
  /** Hide the whole box from assistive tech when something else says the same in words. */
  decorative?: boolean
  className?: string
  style?: CSSProperties
}

/** A rail, an icon and the words "Can run in parallel" around steps that can run at the same time; the group name carries the ids. */
export function ParallelBracket({ ids, children, list = false, showLabel = true, decorative = false, className, style }: ParallelBracketProps) {
  return (
    <div
      role={decorative ? undefined : 'group'}
      aria-label={decorative ? undefined : parallelGroupName(ids)}
      aria-hidden={decorative ? true : undefined}
      data-slot="parallel-bracket"
      className={cn('border-s-2 border-muted-foreground forced-colors:border-[CanvasText]', className)}
      style={style}
    >
      {/* The group's name already says this; hiding the visible copy keeps it from being read twice. */}
      {showLabel && (
        <p aria-hidden className="flex items-center gap-1 px-2 pt-1 text-xs text-muted-foreground">
          <SplitIcon aria-hidden className="size-3 shrink-0" />
          <span className="min-w-0 break-words">Can run in parallel</span>
        </p>
      )}
      {list ? <ol>{children}</ol> : children}
    </div>
  )
}
