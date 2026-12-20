import { useEffect, type RefObject } from 'react'
import { flashRowHighlight } from '@/features/chat-nav/highlightRow'
import { useChecklistStore, type RevealRequest } from '@/state/checklist-store'

/** What the panel is showing right now, as far as a reveal request is concerned. */
export interface RevealView {
  sessionId: string | null
  checklistId: string | null
  loaded: boolean
  /** The requested item has no row under the chosen view (complete under **To do**, or under **Mine** or **All** while completed steps are hidden, or the **Graph** tab). */
  targetHidden: boolean
}

export type RevealVerdict = 'wait' | 'drop' | 'reveal' | 'show-all'

/**
 * A request for another Session is left for when that Session is front; one for the front Session
 * that names a checklist the panel does not hold is dropped, except while the first load is pending.
 * A hidden target asks for the **All** view first and is judged again once its row exists.
 */
export function judgeReveal(request: RevealRequest, view: RevealView): RevealVerdict {
  if (request.sessionId !== view.sessionId) return 'wait'
  if (view.checklistId === null && !view.loaded) return 'wait'
  if (request.checklistId !== view.checklistId) return 'drop'
  return view.targetHidden ? 'show-all' : 'reveal'
}

/** The scrollTop that brings a row fully into view with the least movement. */
export function scrollTopToShow(scroller: { scrollTop: number; clientHeight: number }, row: { top: number; height: number }): number {
  if (row.top < scroller.scrollTop) return row.top
  const bottom = row.top + row.height
  if (bottom > scroller.scrollTop + scroller.clientHeight) return bottom - scroller.clientHeight
  return scroller.scrollTop
}

/** A rendered item: where it sits in the scroller's content, and what to do to it. */
export interface RevealRow {
  top: number
  height: number
  focusTick: () => void
  flash: () => void
}

export interface RevealScroller {
  scrollTop: number
  clientHeight: number
}

interface RunReveal {
  request: RevealRequest
  view: RevealView
  scroller: RevealScroller
  findRow: (itemId: string) => RevealRow | null
  clear: () => void
  showAll: (itemId: string) => void
}

/** Scrolls to, focuses and flashes the requested item, then clears the one-shot request. */
export function runReveal({ request, view, scroller, findRow, clear, showAll }: RunReveal): void {
  const verdict = judgeReveal(request, view)
  if (verdict === 'wait') return
  if (verdict === 'show-all') {
    // The request stays: the view change re-renders the rows, then this runs again with a row to find.
    showAll(request.itemId)
    return
  }
  const row = verdict === 'reveal' ? findRow(request.itemId) : null
  if (row !== null) {
    scroller.scrollTop = scrollTopToShow(scroller, row)
    row.focusTick()
    row.flash()
  }
  clear()
}

interface ScrollerElement extends RevealScroller {
  querySelectorAll: (selectors: string) => ArrayLike<HTMLElement>
  getBoundingClientRect: () => { top: number }
}

/** Finds the row by its item id and measures it against the scroller's content, not the viewport. */
export function findRevealRow(scroller: ScrollerElement, itemId: string): RevealRow | null {
  for (const element of Array.from(scroller.querySelectorAll('[data-checklist-item]'))) {
    if (element.dataset.checklistItem !== itemId) continue
    return {
      top: element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop,
      height: element.getBoundingClientRect().height,
      // The row's own scroll is already done; a focus scroll would fight it.
      focusTick: () => element.querySelector<HTMLElement>("[data-slot='checkbox-item']")?.focus({ preventScroll: true }),
      flash: () => flashRowHighlight(element)
    }
  }
  return null
}

/** How the panel hides items and switches to **All**, so a reveal can reach any item. */
export interface RevealViewControl {
  isHidden: (itemId: string) => boolean
  /** Switches to **All**; `itemId` is the target, so a completed one the toggle hides can be listed for the reveal. */
  showAll: (itemId: string) => void
}

/** Consumes #2014's one-shot reveal request once the panel shows the right Session and checklist. */
export function useRevealRequest(view: Omit<RevealView, 'targetHidden'>, scrollerRef: RefObject<HTMLElement | null>, { isHidden, showAll }: RevealViewControl): void {
  const request = useChecklistStore((state) => state.revealRequest)
  const { sessionId, checklistId, loaded } = view
  useEffect(() => {
    const scroller = scrollerRef.current
    if (request === null || scroller === null) return
    runReveal({
      request,
      view: { sessionId, checklistId, loaded, targetHidden: isHidden(request.itemId) },
      scroller,
      findRow: (itemId) => findRevealRow(scroller, itemId),
      clear: () => useChecklistStore.getState().clearReveal(),
      showAll
    })
  }, [request, sessionId, checklistId, loaded, scrollerRef, isHidden, showAll])
}
