// The one slot directly above the composer (#2169, FR-287 to FR-289, FR-292): the most severe live banner, and a **+N more**
// toggle that reveals the rest. The toggle has its own row outside the list, so keyboard focus survives a change of the top banner.
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { COMPOSER_PANEL_MAX_HEIGHT_CLASS } from '@/components/ComposerPanel'
import { FadeCollapse } from '@/components/FadeCollapse'
import { FocusHandoffOnUnmount } from '@/components/FocusHandoffOnUnmount'
import { PaneBanner } from '@/components/PaneBanner'
import { Button } from '@/components/ui/button'
import { focusSessionPane, isFocusStranded } from '@/lib/focus'
import { cn } from '@/lib/utils'
import { demotedBanners, focusHandoffTarget, isSlotOpen, moreToggleName, paneBannerProps, scrollDeltaToReveal, splitBanners, type ComposerBanner } from './composerBanners'

export function ComposerBannerSlot({ sessionId, entries }: { sessionId: string; entries: readonly ComposerBanner[] }) {
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const previouslyShown = useRef<readonly ComposerBanner[]>([])
  const focusLost = useRef(false)
  const focusRevealed = useRef(false)
  const { shown, more } = splitBanners(entries, expanded)
  const open = isSlotOpen(expanded, more)

  // A later pair of banners starts collapsed again rather than inheriting an old expansion.
  if (expanded && more === 0) setExpanded(false)

  useLayoutEffect(() => {
    for (const entry of demotedBanners(previouslyShown.current, entries, shown)) entry.onDemote?.()
    const emptied = shown.length === 0 && previouslyShown.current.length > 0
    previouslyShown.current = shown

    if (focusRevealed.current && open) {
      focusRevealed.current = false
      const list = listRef.current
      const revealed = list?.children[1]
      revealed?.querySelector('button')?.focus({ preventScroll: true })
      // The list is height-capped and scrolls on its own, so the revealed banner is brought into view there, not by a page-level scroll.
      if (list && revealed) list.scrollTop += scrollDeltaToReveal(list.getBoundingClientRect(), revealed.getBoundingClientRect())
      return
    }
    // The leaving block is inert, which drops focus without an unmount to hear about.
    if (emptied && rootRef.current?.contains(document.activeElement)) {
      focusSessionPane(sessionId)
      return
    }
    if (!focusLost.current) return
    focusLost.current = false
    if (!isFocusStranded(document.activeElement, rootRef.current)) return
    const bannerButton = listRef.current?.querySelector('button') ?? null
    const toggle = more > 0 ? toggleRef.current : null
    const target = focusHandoffTarget({ toggle: !!toggle, bannerButton: !!bannerButton })
    if (target === 'pane') focusSessionPane(sessionId)
    else (target === 'toggle' ? toggle : bannerButton)?.focus({ preventScroll: true })
  })

  const handleFocusLost = () => {
    focusLost.current = true
  }

  return (
    <FadeCollapse show={shown.length > 0}>
      <div ref={rootRef} data-slot="composer-banner-slot" className="flex shrink-0 flex-col gap-1 px-4 pt-2 pb-2">
        <div ref={listRef} id={listId} className={cn('flex flex-col gap-1 overflow-y-auto', COMPOSER_PANEL_MAX_HEIGHT_CLASS)}>
          {shown.map((entry) => (
            <FocusHandoffOnUnmount key={entry.id} onFocusLost={handleFocusLost} className="shrink-0">
              <PaneBanner {...paneBannerProps(entry)}>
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
            </FocusHandoffOnUnmount>
          ))}
        </div>
        {more > 0 && (
          <FocusHandoffOnUnmount onFocusLost={handleFocusLost} className="self-start">
            {/* The name keeps the visible "+N more" and never changes: `aria-expanded` carries the state, so a screen reader is not told the label changed. */}
            <Button
              ref={toggleRef}
              type="button"
              variant="text"
              size="xs"
              className="min-h-8 text-muted-foreground"
              aria-label={moreToggleName(more)}
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => {
                focusRevealed.current = !open
                setExpanded(!open)
              }}
            >
              +{more} more
              {open ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
            </Button>
          </FocusHandoffOnUnmount>
        )}
      </div>
    </FadeCollapse>
  )
}
