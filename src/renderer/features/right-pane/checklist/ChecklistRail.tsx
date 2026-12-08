import { Children, isValidElement, type ReactNode } from 'react'

interface ChecklistRailProps {
  /** Only the metadata that applies, in display order; null and false entries are skipped along with their separators. */
  metadata?: readonly ReactNode[]
  /** The row's actions (the children), kept on the right and on one line while they fit. */
  children: ReactNode
}

/** A row's second line: unboxed metadata joined by `·` on the left, the actions top-right. The metadata never shrinks below its widest entry, so when that plus the actions does not fit the actions wrap to their own right-aligned line instead of covering it; a separator leads its entry so no wrapped line ends with one. */
export function ChecklistRail({ metadata = [], children }: ChecklistRailProps) {
  const shown = Children.toArray(metadata)
  return (
    <div data-testid="checklist-rail" data-slot="checklist-rail" className="flex flex-wrap items-start justify-between gap-x-2">
      {shown.length > 0 && (
        <div data-slot="checklist-rail-metadata" className="flex min-h-6 min-w-min flex-1 flex-wrap items-center gap-x-1 gap-y-0 text-xs tabular-nums text-muted-foreground">
          {shown.map((entry, index) => (
            <div key={isValidElement(entry) && entry.key != null ? entry.key : index} className="inline-flex min-h-6 items-center gap-1 whitespace-nowrap">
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
      <div data-slot="checklist-rail-actions" className="ms-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1">
        {children}
      </div>
    </div>
  )
}
