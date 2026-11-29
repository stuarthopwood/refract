// The one slot directly above the composer (#2169, FR-287 to FR-289, FR-292): shows the most severe live banner and a
// **+N more** toggle that reveals the rest. The toggle sits in its own row, outside the banner list, so keyboard focus
// survives a change of the top banner; the list scrolls inside the shared composer-stack height cap.
import { useEffect, useId, useState } from 'react'
import { COMPOSER_PANEL_MAX_HEIGHT_CLASS } from '@/components/ComposerPanel'
import { FadeCollapse } from '@/components/FadeCollapse'
import { PaneBanner } from '@/components/PaneBanner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { splitBanners, type ComposerBanner } from './composerBanners'

export function ComposerBannerSlot({ entries }: { entries: readonly ComposerBanner[] }) {
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  const { shown, more } = splitBanners(entries, expanded)

  // A later pair of banners starts collapsed again rather than inheriting an old expansion.
  useEffect(() => {
    if (more === 0) setExpanded(false)
  }, [more])

  return (
    <FadeCollapse show={shown.length > 0}>
      <div data-slot="composer-banner-slot" className="flex shrink-0 flex-col gap-1 px-4 pb-2">
        <div id={listId} className={cn('flex flex-col gap-1 overflow-y-auto', COMPOSER_PANEL_MAX_HEIGHT_CLASS)}>
          {shown.map((entry) => (
            <PaneBanner
              key={entry.id}
              framed
              severity={entry.severity}
              title={entry.title}
              detail={entry.detail}
              detailId={entry.detailId}
              detailMono={false}
              role={entry.role}
              aria-label={entry.label}
              data-slot={entry.slot ?? 'pane-banner'}
              data-testid={entry.testId}
              onFocus={entry.onFocus}
              onBlur={entry.onBlur}
              className="shrink-0"
            >
              {entry.actions?.map((action) => (
                <Button
                  key={action.label}
                  type="button"
                  variant={action.variant ?? 'ghost'}
                  size="xs"
                  aria-label={action.ariaLabel}
                  aria-disabled={action.ariaDisabled}
                  aria-describedby={action.describedBy}
                  className={action.className}
                  onClick={action.onClick}
                >
                  {action.label}
                </Button>
              ))}
            </PaneBanner>
          ))}
        </div>
        {more > 0 && (
          <Button
            type="button"
            variant="text"
            size="xs"
            className="self-start text-muted-foreground"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? 'Show fewer' : `+${more} more`}
          </Button>
        )}
      </div>
    </FadeCollapse>
  )
}
