import { useEffect, useRef } from 'react'

/** Marks the horizontal panel group (App.tsx); the toggle attribute below is set on it. */
export const PANEL_MOTION_ROOT_ATTRIBUTE = 'data-panel-motion-root'
const TOGGLING_ATTRIBUTE = 'data-panel-toggling'
// `--motion-panel` (globals.css) plus a frame of slack, so the attribute outlives the transition.
const TOGGLE_MOTION_MS = 220

let clearTimer: number | undefined

/**
 * Turns the width transition on for the next collapse/expand. It is a short-lived attribute, never
 * a permanent class: the library resizes panels through the same `flex-grow` while a splitter is
 * dragged, and a transition there would make the panel lag behind the pointer.
 */
export function animatePanelToggle(): void {
  const root = document.querySelector(`[${PANEL_MOTION_ROOT_ATTRIBUTE}]`)
  if (!root) return
  root.setAttribute(TOGGLING_ATTRIBUTE, '')
  window.clearTimeout(clearTimer)
  clearTimer = window.setTimeout(() => root.removeAttribute(TOGGLING_ATTRIBUTE), TOGGLE_MOTION_MS)
}

/**
 * Returns `animatePanelToggle` gated on the panel group having been on screen already under the
 * same `groupKey`, so the collapse/expand that sizes a freshly mounted group never animates.
 * Call the returned function from layout effects: the key is recorded in a later passive effect.
 */
export function useAnimatePanelToggleWhenSettled(groupKey: string): () => void {
  const settledKey = useRef<string | null>(null)
  useEffect(() => {
    settledKey.current = groupKey
  }, [groupKey])
  return () => {
    if (settledKey.current === groupKey) animatePanelToggle()
  }
}
