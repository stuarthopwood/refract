import { resolveActiveTab, useRightPaneStore } from '@/state/right-pane-store'
import type { TabKey } from '@/state/document-tabs-store'
import { useViewStore, type MainView } from '@/state/view-store'
import { isPaneShown } from '../pane-shown'
import { useSessionDocumentTabs } from '../useSessionDocumentTabs'

/** Whether the user can see the Checklist panel: the pane is on screen and the selected tab is that panel, not another panel or a document. */
export function isChecklistPanelShown(paneOpen: boolean, view: MainView, activeTab: TabKey | null): boolean {
  return isPaneShown(paneOpen, view) && activeTab?.kind === 'panel' && activeTab.id === 'checklist'
}

/** `isChecklistPanelShown` for the Session's pane, read through the same tab resolution the shell renders from. */
export function useChecklistPanelShown(sessionId: string | null): boolean {
  const paneOpen = useRightPaneStore((s) => s.open)
  const activePanelId = useRightPaneStore((s) => s.activePanelId)
  const view = useViewStore((s) => s.view)
  const documents = useSessionDocumentTabs(sessionId)
  return isChecklistPanelShown(paneOpen, view, resolveActiveTab(sessionId, activePanelId, documents))
}
