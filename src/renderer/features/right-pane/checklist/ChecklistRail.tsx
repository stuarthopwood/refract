import { Children, isValidElement, type ReactNode } from 'react'

interface ChecklistRailProps {
  /** Only the metadata that applies, in display order; null and false entries are skipped along with their separators. */
  metadata?: readonly ReactNode[]
  /** The row's actions (the children), kept on the right and on one line while they fit. */
  children: ReactNode
}

/** A row's second line: unboxed metadata joined by `·` on the left, the actions on the right; a row with no metadata shows only its actions. */
export function ChecklistRail({ metadata = [], children }: ChecklistRailProps) {
  const shown = Children.toArray(metadata)
  return (
    <div data-testid="checklist-rail" data-slot="checklist-rail" className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      {shown.length > 0 && (
        <div data-slot="checklist-rail-metadata" className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 text-xs tabular-nums text-muted-foreground">
          {shown.map((entry, index) => (
            <div key={isValidElement(entry) && entry.key != null ? entry.key : index} className="inline-flex min-w-0 items-center gap-1">
              {index > 0 && (
                <span aria-hidden data-slot="checklist-rail-separator">
                  ·
                </span>
              )}
              {entry}
            </div>
          ))}
        </div>
      )}
      <div data-slot="checklist-rail-actions" className="ms-auto flex flex-wrap items-center justify-end gap-1">
        {children}
      </div>
    </div>
  )
}
