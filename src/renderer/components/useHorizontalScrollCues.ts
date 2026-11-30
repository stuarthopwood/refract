import { useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'

/** Width of the `scroll-fade-x` mask in `globals.css`; scroll-into-view margins assume the fade is exactly this wide. */
export const SCROLL_FADE_PX = 24

/**
 * Shows a hidden-scrollbar row can scroll: `data-fade-left`/`data-fade-right` follow the real scroll position for the
 * `scroll-fade-x` class, and a vertical wheel scrolls the row sideways while it can move that way. `contentKey` re-measures
 * when the row's items change; `onResize` runs on mount and whenever the row or one of its items changes size.
 */
export function useHorizontalScrollCues(ref: RefObject<HTMLElement | null>, contentKey: string | number, onResize?: () => void): void {
  const onResizeRef = useRef(onResize)
  useLayoutEffect(() => {
    onResizeRef.current = onResize
  })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const canScrollLeft = () => el.scrollLeft > 0
    const canScrollRight = () => el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    const updateFade = () => {
      el.toggleAttribute('data-fade-left', canScrollLeft())
      el.toggleAttribute('data-fade-right', canScrollRight())
    }
    const handleResize = () => {
      onResizeRef.current?.()
      updateFade()
    }
    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY === 0 || !(event.deltaY > 0 ? canScrollRight() : canScrollLeft())) return
      event.preventDefault()
      el.scrollLeft += event.deltaY
    }
    handleResize()
    el.addEventListener('scroll', updateFade, { passive: true })
    el.addEventListener('wheel', handleWheel, { passive: false })
    // Items are observed too: a count badge appearing widens the content without resizing the row.
    const observer = new ResizeObserver(handleResize)
    observer.observe(el)
    for (const child of el.children) observer.observe(child)
    return () => {
      el.removeEventListener('scroll', updateFade)
      el.removeEventListener('wheel', handleWheel)
      observer.disconnect()
    }
  }, [ref, contentKey])
}
