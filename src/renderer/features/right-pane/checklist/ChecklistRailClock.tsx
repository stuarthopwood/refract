import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { useChecklistClock } from './useChecklistClock'
import { useChecklistPanelShown } from './useChecklistPanelShown'

/** Renders nothing: the rail is mounted for as long as the pane can be, so it is the one owner of the shared clock; the clock follows whether the panel is shown (see `startSharedClock`). */
export function ChecklistRailClock({ sessionId }: { sessionId: string | null }) {
  const items = useChecklistStore((state) => selectSessionChecklist(state, sessionId).checklist?.items)
  useChecklistClock(items, useChecklistPanelShown(sessionId))
  return null
}
