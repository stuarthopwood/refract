import { useStageToggleStore } from '@/state/stage-toggle-store'
import { NAV_HIGHLIGHT_ATTRIBUTE } from '../highlightRow'
import { jumpTopInset } from '../jumpTopInset'
import { getPane, mountedRows, renderedRanges } from './findDom'

const POLL_MS = 80
const GIVE_UP_MS = 3000
const BOTTOM_GAP_PX = 24

export interface RevealTarget {
  sessionId: string
  messageId: string
  ordinal: number
  query: string
  matchCase: boolean
  /** True when the row is already on screen, so there is no jump to wait for. */
  immediate: boolean
  /** The disclosure that must be open for the match text to be in the DOM; opened the way a click does. */
  revealToggleId?: string
  /** Disclosures inside `revealToggleId` that also hide the match text. */
  revealNestedToggleIds?: readonly string[]
  /** Called once when the poll ends without finding the match's text on screen. */
  onGiveUp?: () => void
}

/** After a jump lands (the row carries the landing flash), nudges the scroller so the current
 * match is visible and not hidden under the find bar. Returns a cancel function. */
export function revealMatchWhenLanded(target: RevealTarget): () => void {
  const startedAt = Date.now()
  let timer: number | undefined
  if (target.revealToggleId) {
    const { setManualOpen } = useStageToggleStore.getState()
    setManualOpen(target.sessionId, target.revealToggleId, true)
    for (const id of target.revealNestedToggleIds ?? []) setManualOpen(target.sessionId, id, true)
  }
  function attempt() {
    const pane = getPane(target.sessionId)
    const row = pane ? mountedRows(pane).get(target.messageId) : undefined
    const landed = row?.hasAttribute(NAV_HIGHLIGHT_ATTRIBUTE) ?? false
    if (pane && row && (landed || target.immediate)) {
      const ranges = renderedRanges(row, target.query, target.matchCase)
      // The index can list more matches in a row than the DOM shows (display settings), so the nearest rendered one stands in.
      const range = ranges[Math.min(target.ordinal, ranges.length - 1)]
      // A just-opened body mounts a frame later, so keep polling until its text is there.
      if (range || !target.revealToggleId) {
        if (range) scrollMatchIntoView(pane, range)
        else target.onGiveUp?.()
        return
      }
    }
    if (Date.now() - startedAt < GIVE_UP_MS) timer = window.setTimeout(attempt, POLL_MS)
    else target.onGiveUp?.()
  }
  attempt()
  return () => window.clearTimeout(timer)
}

function scrollMatchIntoView(pane: HTMLElement, range: Range | undefined): void {
  const viewport = pane.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')
  if (!range || !viewport) return
  const rect = range.getBoundingClientRect()
  const view = viewport.getBoundingClientRect()
  const top = view.top + jumpTopInset(viewport)
  if (rect.top < top || rect.bottom > view.bottom - BOTTOM_GAP_PX) viewport.scrollTop += rect.top - top
}
