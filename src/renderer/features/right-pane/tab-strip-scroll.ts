export interface StripView {
  scrollLeft: number
  viewWidth: number
  scrollWidth: number
}

/** A tab's span in the scroller's content coordinates (its left edge already includes the current scroll). */
export interface TabSpan {
  start: number
  width: number
}

/** The scroll offset that shows `tab` with the least movement, kept `edgeMargin` clear of each view edge (the width of a scroll fade overlaying it) and clamped to the scrollable range; a tab too wide to fit lines up at its start. Moves the strip's own scroller only, never an ancestor like `scrollIntoView` can. A view with no width (pane closed, strip squeezed out) cannot show anything, so it stays put. */
export function scrollLeftToReveal({ scrollLeft, viewWidth, scrollWidth }: StripView, { start, width }: TabSpan, edgeMargin = 0): number {
  if (viewWidth <= 0) return scrollLeft
  const clamp = (offset: number) => Math.min(Math.max(offset, 0), Math.max(scrollWidth - viewWidth, 0))
  const clearStart = start - edgeMargin
  const clearEnd = start + width + edgeMargin
  if (clearEnd - clearStart >= viewWidth || clearStart < scrollLeft) return clamp(clearStart)
  if (clearEnd > scrollLeft + viewWidth) return clamp(clearEnd - viewWidth)
  return scrollLeft
}
