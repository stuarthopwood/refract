import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { ChecklistItem } from '../../../../shared/checklist'
import { useChecklistClockStore } from '@/state/checklist-clock'
import { msToNextChange } from './time-box'

export const FAST_TICK_MS = 1000
export const SLOW_TICK_MS = 15_000
/** A chip this close to a change ticks every second so its minutes and its colour land on time. */
export const FAST_WITHIN_MS = 120_000

/** The wait until the next tick: a second while any step is within two minutes of a change, fifteen seconds otherwise. */
export function tickDelay(items: readonly ChecklistItem[], now: number): number {
  for (const item of items) {
    const ahead = msToNextChange(item, now)
    if (ahead !== null && ahead <= FAST_WITHIN_MS) return FAST_TICK_MS
  }
  return SLOW_TICK_MS
}

/** Ticks `onNow` now and then at the pace `tickDelay` gives for the items read at that moment; returns the stop. */
export function startChecklistClock(readItems: () => readonly ChecklistItem[], onNow: (now: number) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const tick = (): void => {
    const now = Date.now()
    onNow(now)
    timer = setTimeout(tick, tickDelay(readItems(), now))
  }
  tick()
  return () => clearTimeout(timer)
}

const subscribeVisibility = (notify: () => void): (() => void) => {
  document.addEventListener('visibilitychange', notify)
  return () => document.removeEventListener('visibilitychange', notify)
}
const isVisible = (): boolean => document.visibilityState !== 'hidden'

/** Drives the shared clock while the panel is mounted and the window is visible, and stops it otherwise. */
export function useChecklistClock(items: readonly ChecklistItem[] | undefined): void {
  const visible = useSyncExternalStore(subscribeVisibility, isVisible, () => true)
  const itemsRef = useRef(items)
  itemsRef.current = items
  const timed = items?.some((item) => item.timeBox !== undefined) === true
  useEffect(() => {
    if (!visible || !timed) return
    return startChecklistClock(
      () => itemsRef.current ?? [],
      (now) => useChecklistClockStore.setState({ now })
    )
    // A change in the items' statuses moves the next boundary, so the pace is re-read when they change.
  }, [visible, timed, items])
}
