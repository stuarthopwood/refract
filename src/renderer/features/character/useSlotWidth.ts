import { useLayoutEffect, useState } from 'react'

/** The content width of a slot in whole CSS pixels, null until it is measured; attach `ref` to the slot element. */
export function useSlotWidth(): { ref: (element: HTMLElement | null) => void; width: number | null } {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!element) return undefined
    const measure = (): void => setWidth(Math.floor(element.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return { ref: setElement, width }
}
