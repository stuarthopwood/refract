import { useMemo } from 'react'
import { useChecklistClockStore } from '@/state/checklist-clock'
import type { ChecklistItem } from '../../../../shared/checklist'
import { timeGroupKey } from './checklist-time-order'

/**
 * The shared clock's `now` as the list's sort needs it: read again only when the items change or a step moves to another
 * time group, so the 1 s tick that moves no step re-renders nothing here and re-sorts nothing.
 */
export function useOrderingNow(items: readonly ChecklistItem[]): number {
  const groupKey = useChecklistClockStore((state) => timeGroupKey(items, state.now))
  // The key stands for `now`: whatever it hides cannot change the order, so a stale `now` here sorts the same.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => useChecklistClockStore.getState().now, [items, groupKey])
}
