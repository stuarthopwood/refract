// Pure model of the one banner slot above the composer (#2169, FR-287 to FR-289): the entry shape the banner hooks return,
// the severity order and the "+N more" split. Rendering lives in `ComposerBannerSlot.tsx`.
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
  /** Id on the detail node, for an action's `aria-describedby`. */
  detailId?: string
  /** Each migrated banner passes the role it already had (FR-290); absent means the tone's default. */
  role?: string
  label?: string
  /** `data-slot` and `data-testid` that scripts and tests already select on. */
  slot?: string
  testId?: string
  actions?: ComposerBannerAction[]
  onFocus?: FocusEventHandler<HTMLElement>
  onBlur?: FocusEventHandler<HTMLElement>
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
