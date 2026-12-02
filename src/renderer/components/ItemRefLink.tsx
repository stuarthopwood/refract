// A `#123` / `owner/repo#123` reference in chat prose (#1155): a link with a hover Item card. The
// lookup runs only on hover, focus or click (#610: no existence check at render time) and is cached
// for five minutes per repository and number. A plain click pins an in-Project item in the right
// pane (#1950); the type icon stays neutral until a lookup (or a cached one) has resolved the type.
import * as React from 'react'
import { InlineStatus } from '@/components/InlineStatus'
import { UserAvatar } from '@/components/UserAvatar'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { StatePill } from '@/features/pull-requests/StatePill'
import { READOUT_CHECK_DISPLAY } from '@/features/pull-requests/check-display'
import { Badge } from '@/components/ui/badge'
import { EyeIcon, MessageSquareWarningIcon, UserCheckIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { usePinnedPanelsStore } from '@/state'
import { ReorderAnnouncer } from '@/components/reorder/ReorderAnnouncer'
import type { ItemCard } from '../../shared/ipc-item-refs'
import type { Repository } from '../../shared/model'
import { linkClassName } from '@/features/chat/linkStyles'
import { cardKeyOf, lookupCard, peekCard, peekCardByKey, refreshCard, subscribeCard } from './itemCardCache'
import { ownerRepoOf, resolveItemRef } from './itemRefs'
import { ItemTypeIcon, itemDisplayState, itemTypeVisual } from './ItemTypeIcon'
import { isMiddleButton, openItemRef, wantsBrowser } from './openItemRef'
import { openInBrowser } from '@/lib/openInBrowser'

// The underline and the type icon are the non-colour cues (WCAG 1.4.1) when the reference is not a link of its own.
const NESTED_CLASS = 'text-accent-text underline underline-offset-2 [overflow-wrap:anywhere]'

// Words and icons carry the meaning; the colour only reinforces it.
const CHECKS_KEY = { passing: 'pass', failing: 'fail', pending: 'pending' } as const
const REVIEW_DISPLAY = {
  approved: { icon: UserCheckIcon, label: 'Approved', colorClass: 'text-severity-success' },
  'changes-requested': { icon: MessageSquareWarningIcon, label: 'Changes requested', colorClass: 'text-severity-error' },
  'review-required': { icon: EyeIcon, label: 'Review required', colorClass: 'text-severity-warning' }
} as const

/** Checks and review state of a pull request; each is absent when GitHub reports none. */
function PullRequestStatus({ card }: { card: ItemCard }) {
  const checks = card.checks ? READOUT_CHECK_DISPLAY[CHECKS_KEY[card.checks]] : null
  const review = card.reviewState ? REVIEW_DISPLAY[card.reviewState] : null
  if (!checks && !review) return null
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      {checks && (
        <span className={cn('inline-flex items-center gap-1', checks.colorClass)}>
          <checks.icon aria-hidden className="size-4" />
          {checks.label}
        </span>
      )}
      {review && (
        <span className={cn('inline-flex items-center gap-1', review.colorClass)}>
          <review.icon aria-hidden className="size-4" />
          {review.label}
        </span>
      )}
    </div>
  )
}

export function ItemCardBody({ card }: { card: ItemCard }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-xs font-medium">
        <ItemTypeIcon card={card} />
        {itemTypeVisual(card).label}
      </div>
      <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
        {card.ownerRepo} on {new Date(card.createdAt).toLocaleDateString()}
      </div>
      <div className="font-medium [overflow-wrap:anywhere]">
        {card.title} <span className="text-muted-foreground">#{card.number}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <StatePill state={itemDisplayState(card)} kind={card.kind} />
        <UserAvatar name={card.authorLogin} src={card.avatarDataUrl ?? undefined} size="xs" />
        <span className="text-xs [overflow-wrap:anywhere]">{card.authorLogin}</span>
      </div>
      {card.kind === 'pull-request' && card.baseRef && card.headRef && (
        <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {card.baseRef} &larr; {card.headRef}
        </div>
      )}
      {card.kind === 'pull-request' && <PullRequestStatus card={card} />}
      {card.labels.length > 0 && (
        <ul aria-label="Labels" className="flex flex-wrap gap-1">
          {card.labels.map((label) => (
            <li key={label}>
              <Badge variant="secondary" className="max-w-full">
                <span className="truncate" title={label}>
                  {label}
                </span>
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export interface ItemRefLinkProps {
  text: string
  /** The Project the text belongs to. Undefined resolves only `owner/repo#123`, which opens on GitHub. */
  repository: Repository | undefined
  sessionId: string | null
  streaming?: boolean
  /** Inside a button or link (FR-258): a non-focusable span with the hover card, so a click runs the enclosing action. */
  nested?: boolean
}

export function ItemRefLink({ text, repository, sessionId, streaming = false, nested = false }: ItemRefLinkProps) {
  const target = React.useMemo(() => resolveItemRef(text, repository), [text, repository])
  const [card, setCard] = React.useState<ItemCard | null | 'loading'>('loading')
  const [open, setOpen] = React.useState(false)
  // A card arriving later (lookup, prefetch, refresh) fills the cache; only the link of that key re-renders to read it.
  const cardKey = target ? cardKeyOf(target) : null
  const subscribe = React.useCallback((listener: () => void) => (cardKey === null ? () => {} : subscribeCard(cardKey, listener)), [cardKey])
  const getCard = React.useCallback(() => (cardKey === null ? undefined : peekCardByKey(cardKey)), [cardKey])
  const cachedCard = React.useSyncExternalStore(subscribe, getCard, getCard)
  // Polite "opened in the right pane" text; the serial makes a repeated identical message announce again.
  const [announcement, announce] = React.useReducer((prev: { text: string; serial: number }, text: string) => ({ text, serial: prev.serial + 1 }), { text: '', serial: 0 })
  const contentId = React.useId()
  if (!target) return <>{text}</>
  // Inert while streaming, like every other link in a live message.
  if (streaming) return <span className="text-accent-text underline underline-offset-2">{text}</span>

  const openItem = (event: React.MouseEvent<HTMLElement>): void => {
    void openItemRef(
      { target, sessionId, opener: event.currentTarget, toBrowser: wantsBrowser(event), ownerRepo: ownerRepoOf(target, repository) },
      { lookup: lookupCard, pin: (kind, pinTarget) => usePinnedPanelsStore.getState().pin(kind, pinTarget), openUrl: openInBrowser }
    ).then((pinned) => {
      if (pinned) announce(`${pinned === 'pull-request' ? 'Pull request' : 'Issue'} #${target.number} opened in the right pane`)
    })
  }
  const typeWord = itemTypeVisual(cachedCard).label
  // The type icon already reads as `#`, so a bare `#123` shows `123`; the hash stays in the accessible name
  // and the copied text (a qualified `owner/repo#123` keeps its separator, so it is shown whole).
  const dropsHash = text.startsWith('#')
  const hashed = (
    <>
      <ItemTypeIcon card={cachedCard} className="mr-1" />
      {typeWord && <span className="sr-only">{typeWord} </span>}
      {dropsHash && <span className="sr-only">#</span>}
      {dropsHash ? text.slice(1) : text}
    </>
  )
  const label = dropsHash ? <span className="whitespace-nowrap">{hashed}</span> : hashed

  const trigger = nested ? (
    // No tab stop and no second interactive element: the enclosing row's button takes the click (FR-258).
    <span className={NESTED_CLASS} aria-describedby={open ? contentId : undefined}>
      {label}
    </span>
  ) : (
    <Button
      type="button"
      variant="link"
      className={cn(linkClassName, 'inline h-auto min-h-6 p-0 whitespace-normal')}
      aria-describedby={open ? contentId : undefined}
      onClick={openItem}
      // Read back by `useItemRefPrefetch` to find the references a message really renders.
      data-item-ref={text}
      // Middle click does not raise `click`; without the mousedown guard Windows starts autoscroll.
      onMouseDown={(event) => {
        if (isMiddleButton(event.button)) event.preventDefault()
      }}
      onAuxClick={(event) => {
        if (isMiddleButton(event.button)) openItem(event)
      }}
    >
      {label}
    </Button>
  )
  // No Project: nothing to look up, so no card; the click still opens GitHub.
  if (!repository) return trigger

  return (
    <>
      <HoverCard
        openDelay={300}
        onOpenChange={(isOpen) => {
          setOpen(isOpen)
          if (!isOpen) return
          // A cached card shows at once and is refreshed behind it; only an uncached one shows Loading.
          const cached = peekCard(target)
          setCard(cached ?? 'loading')
          if (cached) void refreshCard(target).then((fresh) => fresh && setCard(fresh))
          else void lookupCard(target).then(setCard)
        }}
      >
        <HoverCardTrigger asChild>{trigger}</HoverCardTrigger>
        {/* The card is portalled, but React still bubbles its clicks to an enclosing row's action. */}
        <HoverCardContent id={contentId} side="top" align="start" onClick={nested ? (event) => event.stopPropagation() : undefined}>
          {card === 'loading' ? (
            <InlineStatus tone="loading" density="compact" className="p-0">
              Loading {text}…
            </InlineStatus>
          ) : card ? (
            <ItemCardBody card={card} />
          ) : (
            <InlineStatus tone="notice" density="compact" className="p-0">
              Could not load {text}.
            </InlineStatus>
          )}
        </HoverCardContent>
      </HoverCard>
      {!nested && <ReorderAnnouncer text={announcement.text} serial={announcement.serial} />}
    </>
  )
}
