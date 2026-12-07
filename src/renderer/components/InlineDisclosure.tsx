import * as React from 'react'
import { disclosureToggleClassName } from '@/features/chat/linkStyles'
import { cn } from '@/lib/utils'

export interface InlineDisclosureProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  contentId: string
  label: React.ReactNode
  /** A fuller name for the toggle when the visible label alone does not say what it opens; it must still start with the visible words. */
  ariaLabel?: string
  children: React.ReactNode
}

export function InlineDisclosure({ open, onOpenChange, contentId, label, ariaLabel, children }: InlineDisclosureProps) {
  const buttonRef = React.useRef<HTMLButtonElement>(null)

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !open) return
      event.stopPropagation()
      onOpenChange(false)
      buttonRef.current?.focus()
    },
    [open, onOpenChange]
  )

  return (
    <div className="space-y-1" onKeyDown={open ? handleKeyDown : undefined}>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        aria-label={ariaLabel}
        onClick={() => onOpenChange(!open)}
        className={cn(disclosureToggleClassName, 'max-w-full')}
      >
        {/* A long label truncates inside the toggle rather than pushing past a narrow pane. */}
        <span className="truncate">{label}</span>
      </button>
      <div id={contentId} hidden={!open} className="space-y-2">
        {children}
      </div>
    </div>
  )
}
