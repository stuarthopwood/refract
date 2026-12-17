import { useLayoutEffect, useState } from 'react'
import { slotHeightBudget } from './characterSize'

export interface SlotBudget {
  /** Content width of the slot, whole CSS pixels. */
  width: number
  /** The slot's share of the enclosing `nav` height, whole CSS pixels. */
  maxHeight: number
}

/** Measures the slot and its `nav`, and re-measures on any resize of either; returns the stop function. */
export function observeSlotBudget(element: HTMLElement, onChange: (budget: SlotBudget) => void): () => void {
  const nav = element.closest('nav')
  const measure = (): void => onChange({ width: Math.floor(element.clientWidth), maxHeight: slotHeightBudget(nav?.clientHeight ?? Number.POSITIVE_INFINITY) })
  measure()
  const observer = new ResizeObserver(measure)
  observer.observe(element)
  if (nav) observer.observe(nav)
  return () => observer.disconnect()
}

/** The room a Session list slot has to draw in, null until measured; attach `ref` to a slot that stays mounted. */
export function useSlotBudget(): { ref: (element: HTMLElement | null) => void; budget: SlotBudget | null } {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [budget, setBudget] = useState<SlotBudget | null>(null)
  useLayoutEffect(() => (element ? observeSlotBudget(element, (next) => setBudget((prev) => (prev?.width === next.width && prev.maxHeight === next.maxHeight ? prev : next))) : undefined), [element])
  return { ref: setElement, budget }
}
