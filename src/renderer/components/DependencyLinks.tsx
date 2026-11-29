import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface DependencyLinksProps extends Omit<ComponentProps<'p'>, 'children'> {
  /** The words before the links, such as "Waiting on". */
  lead: string
  /** The ids to link, shown as `#<id>`. */
  ids: readonly string[]
  onOpen: (id: string) => void
}

/** A compact "Waiting on #i2, #i3" line: each id is a focusable link-style button that opens that item. */
export function DependencyLinks({ lead, ids, onOpen, className, ...props }: DependencyLinksProps) {
  if (ids.length === 0) return null
  return (
    <p className={cn('text-xs text-muted-foreground', className)} {...props}>
      {lead}{' '}
      {ids.map((id, index) => (
        <span key={id}>
          <Button type="button" variant="link" size="xs" className="px-1 text-xs" aria-label={`Go to item ${id}`} onClick={() => onOpen(id)}>
            #{id}
          </Button>
          {index < ids.length - 1 ? ', ' : null}
        </span>
      ))}
    </p>
  )
}
