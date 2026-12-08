import { Children, isValidElement, type ReactNode } from 'react'

interface ChecklistRailProps {
  /** Only the metadata that applies, in display order; null and false entries are skipped along with their separators. */
  metadata?: readonly ReactNode[]
  /** The row's actions (the children), kept on the right and on one line while they fit. */
  children: ReactNode
}

/** A row's second line: unboxed metadata joined by `·` on the left, the actions pinned top-right; only the metadata may wrap, and a separator trails its entry so no wrapped line starts with one. */
export function ChecklistRail({ metadata = [], children }: ChecklistRailProps) {
  const shown = Children.toArray(metadata)
  return (
    <div data-testid="checklist-rail" data-slot="checklist-rail" className="flex items-start justify-between gap-x-2">
      {shown.length > 0 && (
        <div data-slot="checklist-rail-metadata" className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-0 text-xs tabular-nums text-muted-foreground">
          {shown.map((entry, index) => (
            <div key={isValidElement(entry) && entry.key != null ? entry.key : index} className="inline-flex min-h-6 items-center gap-1 whitespace-nowrap">
              {entry}
              {index < shown.length - 1 && (
                <span aria-hidden data-slot="checklist-rail-separator">
                  ·
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      <div data-slot="checklist-rail-actions" className="ms-auto flex shrink-0 items-center justify-end gap-1">
        {children}
      </div>
    </div>
  )
}
