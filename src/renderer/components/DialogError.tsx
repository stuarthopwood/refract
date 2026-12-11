import { cn } from '@/lib/utils'
import { InlineStatus } from '@/components/InlineStatus'

/**
 * A dialog's failure line: always mounted so setting `message` is announced, and visually empty (screen-reader-only)
 * while there is none. `compact` is the small type of a list or popover; `className` and `title` let a tight
 * container bound a long message and offer the full text on hover.
 */
export function DialogError({
  message,
  id,
  density,
  className,
  title
}: {
  message: string | null | undefined
  id?: string
  density?: 'block' | 'compact'
  className?: string
  title?: string
}) {
  return (
    <InlineStatus tone="error" id={id} density={density} title={title} className={cn('p-0', !message && 'sr-only', className)}>
      {message ?? ''}
    </InlineStatus>
  )
}
