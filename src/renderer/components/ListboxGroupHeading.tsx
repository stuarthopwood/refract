import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// The heading of a listbox `role="group"`: the group points at it with `aria-labelledby`, and it
// is `presentation` so a screen reader does not announce it as an option.
export function ListboxGroupHeading({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  return (
    <div id={id} role="presentation" className={cn('px-2 py-1 text-xs font-medium text-muted-foreground', className)}>
      {children}
    </div>
  )
}
