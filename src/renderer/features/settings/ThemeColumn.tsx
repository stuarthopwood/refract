import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { ScrollArea } from '@/components/ui/scroll-area'

/** The columns stack by their own width: each is at least 14rem, so the grid drops to one column when Settings is narrow (FR-351). */
export const THEME_GRID_CLASS = 'grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] items-start gap-x-4 gap-y-2'

/** About 9.5 rows (25rem), so the Dark column ends on a half row as a scroll cue; a short column such as Custom keeps its own height. Set on the viewport, as a root `max-h` would not make it scroll. */
export const THEME_COLUMN_MAX_HEIGHT_CLASS = '[&>[data-slot=scroll-area-viewport]]:max-h-100'

/** Scroll offset that centres a row of `rowHeight` at `rowTop` (measured from the content top) in a viewport of `viewportHeight`. */
export function centeredScrollTop(rowTop: number, rowHeight: number, viewportHeight: number): number {
  return rowTop - (viewportHeight - rowHeight) / 2
}

interface ThemeColumnProps {
  /** Id of the heading, which names the radiogroup. */
  headingId: string
  heading: string
  children: ReactNode
}

/** One labelled radiogroup: the heading stays above its own scroll area, and the selected row is scrolled into view once on mount (FR-350, FR-352). */
export function ThemeColumn({ headingId, heading, children }: ThemeColumnProps) {
  const viewportRef = useRef<HTMLDivElement>(null)

  // Sets the column's own scrollTop: scrollIntoView would also scroll the Settings page.
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const active = viewport?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
    if (!viewport || !active) return
    const offset = active.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop
    viewport.scrollTop = centeredScrollTop(offset, active.offsetHeight, viewport.clientHeight)
  }, [])

  return (
    <div role="radiogroup" aria-labelledby={headingId} className="flex min-w-0 flex-col gap-1">
      <p id={headingId} className="ml-1 pl-2 pr-2 pt-1 text-xs text-muted-foreground">{heading}</p>
      <ScrollArea viewportRef={viewportRef} className={THEME_COLUMN_MAX_HEIGHT_CLASS}>
        {/* Padding keeps the row focus ring inside the scroll edge (FR-354). */}
        <div className="flex flex-col gap-1 p-1 pr-2">{children}</div>
      </ScrollArea>
    </div>
  )
}
