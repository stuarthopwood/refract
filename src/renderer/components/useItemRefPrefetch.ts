// Warms the Item cards of a chat message's `#123` references once the message is on screen (#1947):
// the references come from the DOM (`data-item-ref`), so code spans and links are never fetched.
import * as React from 'react'
import type { Repository } from '../../shared/model'
import { prefetchCards } from './itemCardCache'
import { resolveItemRef, type ItemRefTarget } from './itemRefs'

const ITEM_REF_ATTRIBUTE = 'data-item-ref'
// Where `requestIdleCallback` is missing a short timer stands in; the idle timeout bounds a busy main thread.
const IDLE_TIMEOUT_MS = 2000
const FALLBACK_DELAY_MS = 200

function renderedTargets(root: HTMLElement, repository: Repository): ItemRefTarget[] {
  const targets: ItemRefTarget[] = []
  for (const element of root.querySelectorAll(`[${ITEM_REF_ATTRIBUTE}]`)) {
    const target = resolveItemRef(element.getAttribute(ITEM_REF_ATTRIBUTE) ?? '', repository)
    if (target) targets.push(target)
  }
  return targets
}

/**
 * One batched prefetch for the references inside `containerRef`, run from an idle callback after the
 * container first intersects the viewport. Never while `enabled` is false (streaming, or a view that
 * keeps hover-only lookup) and at most once per mounted message.
 */
export function useItemRefPrefetch(containerRef: React.RefObject<HTMLElement | null>, enabled: boolean, repository: Repository | undefined): void {
  const done = React.useRef(false)
  React.useEffect(() => {
    const root = containerRef.current
    if (!enabled || !repository || repository.remote?.kind !== 'has' || done.current || !root || typeof IntersectionObserver === 'undefined') return
    let idleHandle: number | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let cancelled = false
    const run = (): void => {
      if (cancelled) return
      done.current = true
      prefetchCards(renderedTargets(root, repository))
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      observer.disconnect()
      if (typeof requestIdleCallback === 'function') idleHandle = requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS })
      else timer = setTimeout(run, FALLBACK_DELAY_MS)
    })
    observer.observe(root)
    return () => {
      cancelled = true
      observer.disconnect()
      if (idleHandle !== undefined) cancelIdleCallback(idleHandle)
      clearTimeout(timer)
    }
  }, [containerRef, enabled, repository])
}
