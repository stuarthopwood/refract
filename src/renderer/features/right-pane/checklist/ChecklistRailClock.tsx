import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { useChecklistRailClock } from './useChecklistClock'

/** Renders nothing: the rail is mounted while the panel is closed, so it keeps the shared clock right for the overdue badge (FR-655); the shown panel's own clock takes over. */
export function ChecklistRailClock({ sessionId, panelShown }: { sessionId: string | null; panelShown: boolean }) {
  const items = useChecklistStore((state) => selectSessionChecklist(state, sessionId).checklist?.items)
  useChecklistRailClock(items, panelShown)
  return null
}
