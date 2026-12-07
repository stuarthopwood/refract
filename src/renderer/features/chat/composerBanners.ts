// Pure model of the banner slot above the composer (#2169, FR-287 to FR-289); rendering lives in `ComposerBannerSlot.tsx`.
import type { FocusEventHandler, ReactNode } from 'react'
import type { PaneBannerSeverity } from '@/components/PaneBanner'

export interface ComposerBannerAction {
  label: string
  ariaLabel?: string
  variant?: 'default' | 'ghost' | 'text'
  className?: string
  /** `aria-disabled` rather than `disabled`, so the button stays focusable and its reason can be read. */
  ariaDisabled?: boolean
  describedBy?: string
  onClick: () => void
}

export interface ComposerBanner {
  /** Stable per banner: the React key, so a button keeps focus while the list changes around it. */
  id: string
  severity: PaneBannerSeverity
  title: ReactNode
  detail?: ReactNode
  /** Each migrated banner passes the role it already had (FR-290); absent means the tone's default. */
  role?: string
  label?: string
  /** `data-slot` and `data-testid` that scripts and tests already select on. */
  slot?: string
  testId?: string
  actions?: ComposerBannerAction[]
  onFocus?: FocusEventHandler<HTMLElement>
  onBlur?: FocusEventHandler<HTMLElement>
  /** Called when the slot hides this banner behind "+N more" while it stays live, so it can drop focus-restore state. */
  onDemote?: () => void
}

const SEVERITY_RANK: Record<PaneBannerSeverity, number> = { error: 0, warning: 1, paused: 2, info: 3 }

/** Most severe first; equal severities keep the order they were given in (`Array.prototype.sort` is stable). */
export function orderBanners(entries: readonly ComposerBanner[]): ComposerBanner[] {
  return [...entries].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
}

/** `shown` is the most severe entry, or all of them when `expanded`; `more` is how many entries sit behind the most severe (the toggle's N). */
export function splitBanners(entries: readonly ComposerBanner[], expanded: boolean): { shown: ComposerBanner[]; more: number } {
  const ordered = orderBanners(entries)
  return { shown: expanded ? ordered : ordered.slice(0, 1), more: Math.max(0, ordered.length - 1) }
}

/** The hooks' entries in their tie-break order (retry, cost cap, stopped, pause, then long conversation); nulls dropped. */
export function collectBanners(parts: {
  retry: ComposerBanner | null
  costCap: ComposerBanner | null
  stopped: ComposerBanner | null
  pause: ComposerBanner | null
  longConversation: readonly ComposerBanner[]
}): ComposerBanner[] {
  return [parts.retry, parts.costCap, parts.stopped, parts.pause, ...parts.longConversation].filter((entry) => entry !== null)
}

/** Live entries that were shown last render and are now hidden behind the toggle (an ended banner is gone from `entries`). */
export function demotedBanners(previouslyShown: readonly ComposerBanner[], entries: readonly ComposerBanner[], shown: readonly ComposerBanner[]): ComposerBanner[] {
  const shownIds = new Set(shown.map((entry) => entry.id))
  return entries.filter((entry) => !shownIds.has(entry.id) && previouslyShown.some((prev) => prev.id === entry.id))
}

/** A stored expansion means nothing once there is nothing behind the toggle. */
export function isSlotOpen(expanded: boolean, more: number): boolean {
  return expanded && more > 0
}

/** The toggle's accessible name; the visible text stays "+N more", and `aria-expanded` carries the open state. */
export function moreToggleName(more: number): string {
  return `+${more} more ${more === 1 ? 'notice' : 'notices'}`
}

export type FocusHandoffTarget = 'toggle' | 'banner-button' | 'pane'

/** Where focus goes when the control that held it left: the toggle, else the first banner button, else the Session pane. */
export function focusHandoffTarget(has: { toggle: boolean; bannerButton: boolean }): FocusHandoffTarget {
  if (has.toggle) return 'toggle'
  return has.bannerButton ? 'banner-button' : 'pane'
}

/** How far to scroll `container` so `el` shows, keeping the top of `el` visible when it is taller than the container (both as viewport rects). */
export function scrollDeltaToReveal(container: { top: number; bottom: number }, el: { top: number; bottom: number }): number {
  if (el.top < container.top) return el.top - container.top
  if (el.bottom > container.bottom) return Math.min(el.bottom - container.bottom, el.top - container.top)
  return 0
}

/** The `PaneBanner` props for one entry, including the handlers the retry banner uses to track focus. */
export function paneBannerProps(entry: ComposerBanner) {
  return {
    framed: true,
    severity: entry.severity,
    title: entry.title,
    detail: entry.detail,
    detailMono: false,
    role: entry.role,
    'aria-label': entry.label,
    'data-slot': entry.slot ?? 'pane-banner',
    'data-testid': entry.testId,
    onFocus: entry.onFocus,
    onBlur: entry.onBlur
  }
}
