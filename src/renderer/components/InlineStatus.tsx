import type { ComponentProps, ReactNode } from 'react'
import { CircleAlertIcon, TriangleAlertIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

type Tone = 'info' | 'loading' | 'notice' | 'warning' | 'error'

// An error is `alert`; loading, a quiet notice (a failed background refresh) and a warning are `status`; plain info announces nothing.
const ROLE: Record<Tone, 'alert' | 'status' | undefined> = { info: undefined, loading: 'status', notice: 'status', warning: 'status', error: 'alert' }

/** One line of loading, error or empty text in a pane. `block` fills a pane, `compact` sits inside a list or tree; `leading` replaces the error icon or adds one (a spinner). */
export function InlineStatus({
  tone = 'info',
  density = 'block',
  leading,
  className,
  children,
  ...props
}: Omit<ComponentProps<'p'>, 'role'> & { tone?: Tone; density?: 'block' | 'compact'; leading?: ReactNode }) {
  return (
    <p
      data-slot="inline-status"
      data-tone={tone}
      role={ROLE[tone]}
      className={cn(
        density === 'block' ? 'p-4 text-sm' : 'px-2 py-1 text-xs',
        tone === 'error' ? 'text-destructive' : tone === 'warning' ? 'text-notice-warning-fg' : 'text-muted-foreground',
        className
      )}
      {...props}
    >
      {leading}
      {tone === 'error' && (
        <>
          {!leading && <CircleAlertIcon aria-hidden className="mr-1 inline size-[1em] align-[-0.125em]" />}
          {children ? <span className="sr-only">Error: </span> : null}
        </>
      )}
      {tone === 'warning' && (
        <>
          {!leading && <TriangleAlertIcon aria-hidden className="mr-1 inline size-[1em] align-[-0.125em]" />}
          {children ? <span className="sr-only">Warning: </span> : null}
        </>
      )}
      {children}
    </p>
  )
}
