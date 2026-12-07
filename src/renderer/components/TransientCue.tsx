import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * A short visible cue that mirrors something a screen reader is already told through a live region, so it is `aria-hidden` rather than
 * read twice. It occupies no space while `show` is false.
 */
export function TransientCue({ show, className, children }: { show: boolean; className?: string; children: ReactNode }) {
  if (!show) return null
  return (
    <p data-slot="transient-cue" aria-hidden className={cn('text-xs text-muted-foreground', className)}>
      {children}
    </p>
  )
}
