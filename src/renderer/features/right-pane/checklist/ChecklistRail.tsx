import { Children, isValidElement, type ReactNode } from 'react'

interface ChecklistRailProps {
  /** Only the metadata that applies, in display order; null and false entries are skipped along with their separators. */
  metadata?: readonly ReactNode[]
  /** The row's tools (the children), left-aligned after the metadata and on one line while they fit. */
  children: ReactNode
  /** The run action, alone on the right whichever line it lands on. */
  trailing?: ReactNode
}

/** A row's second line: unboxed metadata joined by `·` on the left, the tools straight after it, and the run action alone on the right. The metadata takes only the width it needs (never `flex-1`), so the tools sit at the same place with or without metadata; it never shrinks below its widest entry, so when that plus the tools does not fit they wrap to their own left-aligned line instead of covering it. A separator leads its entry so no wrapped line ends with one. */
export function ChecklistRail({ metadata = [], children, trailing }: ChecklistRailProps) {
  const shown = Children.toArray(metadata)
  return (
    <div data-testid="checklist-rail" data-slot="checklist-rail" className="flex flex-wrap items-start justify-start gap-x-2 gap-y-1">
      {shown.length > 0 && (
        <div data-slot="checklist-rail-metadata" className="flex min-h-6 min-w-min flex-initial flex-wrap items-center gap-x-1 gap-y-0 text-xs tabular-nums text-muted-foreground">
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
      <div data-slot="checklist-rail-actions" className="flex max-w-full shrink-0 flex-wrap items-center justify-start gap-1">
        {children}
      </div>
      {trailing != null && (
        <div data-slot="checklist-rail-run" className="ms-auto flex shrink-0 items-center gap-1">
          {trailing}
        </div>
      )}
    </div>
  )
}
