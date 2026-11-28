import { PaneBanner } from '@/components/PaneBanner'
import { Button } from '@/components/ui/button'
import type { DiskChange } from './disk-change'

interface DiskChangeBarProps {
  change: DiskChange
  /** An answer is running: every button ignores clicks until it settles. */
  busy: boolean
  comparing: boolean
  onReload(): void
  onKeepMine(): void
  onCompare(): void
  onSaveAs(): void
}

/** The alert for a tab with unsaved edits whose file changed or went away on disk. Nothing is overwritten until a button is pressed (FR-042). */
export function DiskChangeBar({ change, busy, comparing, onReload, onKeepMine, onCompare, onSaveAs }: DiskChangeBarProps) {
  const guard = (action: () => void) => () => {
    if (!busy) action()
  }
  const buttonProps = { type: 'button', size: 'sm', 'aria-disabled': busy, className: 'aria-disabled:opacity-50' } as const
  if (change.kind === 'deleted') {
    return (
      // drag-regions-allow: renders above the Markdown editor in the right pane's tab body, below the pane's own header, so it never touches App.tsx's strip despite the `border-b` shape.
      <PaneBanner
        data-testid="disk-change-bar"
        role="none"
        titleRole="alert"
        detailRole="alert"
        className="shrink-0 border-b border-border p-2"
        severity="warning"
        title="This file was deleted"
        detail="Your unsaved text is kept here. Save as recreates the file."
        detailMono={false}
      >
        <Button {...buttonProps} variant="outline" onClick={guard(onSaveAs)}>
          Save as
        </Button>
      </PaneBanner>
    )
  }
  return (
    // drag-regions-allow: renders above the Markdown editor in the right pane's tab body, below the pane's own header, so it never touches App.tsx's strip despite the `border-b` shape.
    <PaneBanner
      data-testid="disk-change-bar"
      role="none"
      titleRole="alert"
      detailRole="alert"
      className="shrink-0 border-b border-border p-2"
      severity="warning"
      title="The agent changed this file on disk"
      detail="Your unsaved changes are kept. Nothing is overwritten until you choose."
      detailMono={false}
    >
      <Button {...buttonProps} variant="outline" onClick={guard(onReload)}>
        Reload
      </Button>
      <Button {...buttonProps} variant="outline" onClick={guard(onKeepMine)}>
        Keep mine
      </Button>
      <Button {...buttonProps} variant="outline" aria-expanded={comparing} onClick={guard(onCompare)}>
        Compare
      </Button>
    </PaneBanner>
  )
}
