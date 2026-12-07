import { useLayoutEffect } from 'react'
import type { RefObject } from 'react'
import { isStripCompact } from './tab-strip-compact'

interface TabStripCompactArgs {
  panelCount: number
  hasDocuments: boolean
  /** The tablist is absent while a lone tab shows as a title, so its arrival has to re-run the measurement. */
  itemCount: number
}

/** Sets `data-compact` on the tablist from its measured width; every compact-only class reads that one attribute. */
export function useTabStripCompact(tabListRef: RefObject<HTMLElement | null>, { panelCount, hasDocuments, itemCount }: TabStripCompactArgs): void {
  useLayoutEffect(() => {
    const el = tabListRef.current
    if (!el) return
    const update = () => el.toggleAttribute('data-compact', isStripCompact({ widthPx: el.clientWidth, panelCount, hasDocuments }))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [tabListRef, panelCount, hasDocuments, itemCount])
}
