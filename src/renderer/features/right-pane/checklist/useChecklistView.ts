import { useSettingsStore } from '@/state/settings-store'
import { DEFAULT_CHECKLIST_VIEW, type ChecklistView } from '../../../../shared/checklistView'

/** The panel's tab, one setting for every Session. The setter is the store's own, so it is stable across renders. */
export function useChecklistView(): [ChecklistView, (view: ChecklistView) => Promise<void>] {
  const view = useSettingsStore((state) => state.settings.checklistView ?? DEFAULT_CHECKLIST_VIEW)
  const setView = useSettingsStore((state) => state.setChecklistView)
  return [view, setView]
}

/** Whether Mine and All list completed steps, one setting for every Session. */
export function useChecklistShowCompleted(): [boolean, (enabled: boolean) => void] {
  const enabled = useSettingsStore((state) => state.settings.checklistShowCompleted ?? false)
  const setEnabled = useSettingsStore((state) => state.setChecklistShowCompleted)
  return [enabled, setEnabled]
}
