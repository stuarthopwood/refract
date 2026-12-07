import { useEffect, useMemo } from 'react'
import type { PanelSize } from 'react-resizable-panels'

/** Marks the horizontal panel group (App.tsx); the toggle attribute below is set on it. */
export const PANEL_MOTION_ROOT_ATTRIBUTE = 'data-panel-motion-root'
const TOGGLING_ATTRIBUTE = 'data-panel-toggling'
// `--motion-panel` (globals.css) plus a frame of slack, so the attribute outlives the transition.
const TOGGLE_MOTION_MS = 220

let clearTimer: number | undefined
let toggling = false
const endListeners = new Set<() => void>()

/**
 * Turns the width transition on for the next collapse/expand. It is a short-lived attribute, never
 * a permanent class: the library resizes panels through the same `flex-grow` while a splitter is
 * dragged, and a transition there would make the panel lag behind the pointer.
 */
export function animatePanelToggle(): void {
  const root = document.querySelector(`[${PANEL_MOTION_ROOT_ATTRIBUTE}]`)
  if (!root) return
  root.setAttribute(TOGGLING_ATTRIBUTE, '')
  toggling = true
  window.clearTimeout(clearTimer)
  clearTimer = window.setTimeout(() => {
    toggling = false
    // A group that unmounted mid-window has no sizes left to sync.
    if (!root.isConnected) return
    root.removeAttribute(TOGGLING_ATTRIBUTE)
    for (const listener of endListeners) listener()
  }, TOGGLE_MOTION_MS)
}

/** Calls `listener` each time a toggle window closes on a mounted group; returns the unsubscribe. */
export function onPanelToggleMotionEnd(listener: () => void): () => void {
  endListeners.add(listener)
  return () => {
    endListeners.delete(listener)
  }
}

/** The gate behind `useAnimatePanelToggleWhenSettled`, kept free of React so it can be driven directly. */
export function createSettledToggleGate(): { settle: (groupKey: string) => void; animate: (groupKey: string) => void } {
  let settledKey: string | null = null
  return {
    settle: (groupKey) => {
      settledKey = groupKey
    },
    animate: (groupKey) => {
      if (settledKey === groupKey) animatePanelToggle()
    }
  }
}

/**
 * Returns `animatePanelToggle` gated on the panel group having been on screen already under the
 * same `groupKey`, so the collapse/expand that sizes a freshly mounted group never animates.
 * Call the returned function from layout effects: the key is recorded in a later passive effect.
 */
export function useAnimatePanelToggleWhenSettled(groupKey: string): () => void {
  const gate = useMemo(createSettledToggleGate, [])
  useEffect(() => gate.settle(groupKey), [gate, groupKey])
  return () => gate.animate(groupKey)
}

/** The `onResize` signature of a `react-resizable-panels` panel. */
export type PanelResizeHandler = (size: PanelSize, id: string | number | undefined, prevSize: PanelSize | undefined) => void

/**
 * The transition fires `onResize` every frame, and each report writes React state and persisted
 * stores. While a toggle window is open only the latest report is kept; `flush` applies it once,
 * against the last size the handler saw, so a zero crossing is still recognised. Outside a window
 * (a drag) every report passes straight through.
 */
export function deferResizeWhilePanelToggles(handler: PanelResizeHandler): { onResize: PanelResizeHandler; flush: () => void } {
  let applied: PanelSize | undefined
  let pending: { size: PanelSize; id: string | number | undefined } | undefined
  return {
    onResize: (size, id, prevSize) => {
      if (toggling) {
        pending = { size, id }
        return
      }
      pending = undefined
      applied = size
      handler(size, id, prevSize)
    },
    flush: () => {
      if (!pending) return
      const { size, id } = pending
      const prevSize = applied
      pending = undefined
      applied = size
      handler(size, id, prevSize)
    }
  }
}

/** `onResize` that skips the per-frame reports of a toggle transition and syncs the final size once. */
export function useResizeAfterPanelToggle(handler: PanelResizeHandler): PanelResizeHandler {
  const deferred = useMemo(() => deferResizeWhilePanelToggles(handler), [handler])
  useEffect(() => onPanelToggleMotionEnd(deferred.flush), [deferred])
  return deferred.onResize
}
