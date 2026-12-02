import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

// `card` is the translucent chat-card fill (#2055) for diff bars that sit on the transcript.
const TONE_CLASS = { muted: 'bg-muted', viewer: 'bg-viewer-tint', card: 'bg-chat-card-bg' } as const
const DENSITY_CLASS = { default: 'px-4 py-2', compact: 'px-2 py-1' } as const

export interface PanelSectionHeaderProps extends Omit<ComponentProps<'div'>, 'children'> {
  /** Lets a caller keep a stable hook for its own tests and scripts. */
  'data-slot'?: string
  /** Left side; truncates when the row is short. Omit to leave `end` at the left edge. */
  start?: ReactNode
  /** Right side; never shrinks, so counts and actions stay whole. */
  end?: ReactNode
  density?: keyof typeof DENSITY_CLASS
  tone?: keyof typeof TONE_CLASS
  /** Code font for a file path; use it when every child is code, not for one slot. */
  mono?: boolean
}

/** The tinted header row of a card or panel section (PR timeline cards, changes tab, diffs). The tint, not a border, separates it from the body; the wrapper owns `overflow-hidden rounded-md`. */
export function PanelSectionHeader({ start, end, density = 'default', tone = 'muted', mono = false, className, ...rest }: PanelSectionHeaderProps) {
  return (
    <div
      data-slot="panel-section-header"
      {...rest}
      className={cn('flex items-center justify-between gap-2 text-xs text-muted-foreground', DENSITY_CLASS[density], TONE_CLASS[tone], mono && 'font-code', className)}
    >
      {start != null && <div className="min-w-0 flex-1 truncate">{start}</div>}
      {end != null && <div className="flex shrink-0 items-center gap-2">{end}</div>}
    </div>
  )
}
