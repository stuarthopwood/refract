import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { useChecklistClock } from './useChecklistClock'

/** Renders nothing: the rail is mounted while the panel is closed, so it keeps the shared clock running for the overdue badge (FR-655). */
export function ChecklistRailClock({ sessionId }: { sessionId: string | null }) {
  const items = useChecklistStore((state) => selectSessionChecklist(state, sessionId).checklist?.items)
  useChecklistClock(items)
  return null
}
