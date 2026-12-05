import { useMemo } from 'react'
import { useChecklistClockStore } from '@/state/checklist-clock'
import type { ChecklistItem } from '../../../../shared/checklist'
import { timeGroupKey } from './checklist-time-order'

/** What the list's sort needs to know of the clock: the time group of every step, which only changes when a step moves group. */
export const selectGroupKey =
  (items: readonly ChecklistItem[]) =>
  (state: { now: number }): string =>
    timeGroupKey(items, state.now)

/** The shared clock's `now`, read from outside a subscription. */
export const readClockNow = (): number => useChecklistClockStore.getState().now

/**
 * The shared clock's `now` as the list's sort needs it: read again only when the items change or a step moves to another
 * time group, so the 1 s tick that moves no step re-renders nothing here and re-sorts nothing.
 */
export function useOrderingNow(items: readonly ChecklistItem[]): number {
  const groupKey = useChecklistClockStore(selectGroupKey(items))
  // The key stands for `now`: whatever it hides cannot change the order, so a stale `now` here sorts the same.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(readClockNow, [items, groupKey])
}
