import * as React from 'react'
import { InfoIcon, OctagonAlertIcon, PauseIcon, TriangleAlertIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export type PaneBannerSeverity = 'error' | 'warning' | 'paused' | 'info'

// Error and warning interrupt, so they default to `alert`; paused and info are `status`. A banner whose own announcer already
// speaks (or that must stay quiet on load) passes its `role` instead. `framed` is the tinted, bordered box of the composer
// stack (#2169); the tint tokens are the ones `check:theme-contrast` already gates.
export const PANE_BANNER_TONES: Record<PaneBannerSeverity, { Icon: React.ElementType; icon: string; framed: string; role: 'alert' | 'status' }> = {
  error: { Icon: OctagonAlertIcon, icon: 'text-destructive', framed: 'border-severity-error bg-severity-error-bg', role: 'alert' },
  warning: { Icon: TriangleAlertIcon, icon: 'text-severity-warning', framed: 'border-severity-warning bg-severity-warning-bg', role: 'alert' },
  paused: { Icon: PauseIcon, icon: 'text-state-paused', framed: 'border-border bg-muted', role: 'status' },
  info: { Icon: InfoIcon, icon: 'text-severity-info', framed: 'border-severity-info bg-severity-info-bg', role: 'status' }
}

interface PaneBannerProps extends Omit<React.ComponentProps<'div'>, 'title'> {
  severity?: PaneBannerSeverity
  title: React.ReactNode
  /** Id on the title node, for a wrapper's `aria-labelledby`. */
  titleId?: string
  detail?: React.ReactNode
  /** Id on the detail node, for an action's `aria-describedby`. */
  detailId?: string
  /** Roles for the title and detail nodes, for a banner whose wrapper is `role="none"` so its buttons stay out of the alert. */
  titleRole?: React.AriaRole
  detailRole?: React.AriaRole
  detailMono?: boolean
  /** Tinted background and border in the tone's colour, for the banner stack above the composer. */
  framed?: boolean
}

function PaneBanner({
  severity = 'error',
  title,
  titleId,
  detail,
  detailMono = true,
  detailId,
  framed = false,
  role = PANE_BANNER_TONES[severity].role,
  titleRole,
  detailRole,
  className,
  children,
  ...props
}: PaneBannerProps) {
  const tone = PANE_BANNER_TONES[severity]
  return (
    <div
      data-slot="pane-banner"
      role={role}
      className={cn('grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-left text-sm', framed && cn('rounded-md border px-4 py-2', tone.framed), className)}
      {...props}
    >
      <span className="flex h-5 items-center">
        <tone.Icon aria-hidden className={cn('size-4', tone.icon)} />
      </span>
      <div id={titleId} role={titleRole} className="font-medium text-foreground">{title}</div>
      {detail != null && detail !== '' && (
        <div
          id={detailId}
          data-slot="pane-banner-detail"
          role={detailRole}
          className={cn(
            'col-start-2 text-xs text-muted-foreground [overflow-wrap:anywhere] select-text',
            detailMono && 'font-code'
          )}
        >
          {detail}
        </div>
      )}
      {children && <div className="col-start-2 mt-1 flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

export { PaneBanner }
