import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** What a link says after its id: the step's short title, and ", complete" in words for a finished one. */
export interface DependencyDetail {
  title: string
  complete?: boolean
}

interface DependencyLinksProps extends Omit<ComponentProps<'p'>, 'children'> {
  /** The words before the links, such as "Waiting on". */
  lead: string
  /** The ids to link, shown as `#<id>`. */
  ids: readonly string[]
  /** Per id, a title shown after it so a link reads "#i1 Build"; an id without an entry shows as a bare `#<id>`. */
  details?: Readonly<Record<string, DependencyDetail>>
  onOpen: (id: string) => void
}

const linkLabel = (id: string, detail: DependencyDetail | undefined): string =>
  detail === undefined ? `#${id}` : `#${id} ${detail.title}${detail.complete === true ? ', complete' : ''}`

/** A compact "Waiting on #i2, #i3" line: each id is a focusable link-style button that opens that item. */
export function DependencyLinks({ lead, ids, details, onOpen, className, ...props }: DependencyLinksProps) {
  if (ids.length === 0) return null
  return (
    <p className={cn('text-xs text-muted-foreground', className)} {...props}>
      {lead}{' '}
      {ids.map((id, index) => {
        const detail = details?.[id]
        const label = linkLabel(id, detail)
        return (
          <span key={id}>
            {/* A title can be long, so a titled link wraps instead of pushing the line past the panel. */}
            <Button
              type="button"
              variant="link"
              size="xs"
              className={cn('px-1 text-xs', detail !== undefined && 'h-auto whitespace-normal text-start')}
              aria-label={`Go to ${label}`}
              onClick={() => onOpen(id)}
            >
              {label}
            </Button>
            {index < ids.length - 1 ? ', ' : null}
          </span>
        )
      })}
    </p>
  )
}
