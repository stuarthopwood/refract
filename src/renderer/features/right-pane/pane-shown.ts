import type { MainView } from '@/state/view-store'

/** Whether the right pane is on screen: open, and in the chat view (every other view leaves it mounted but inert). */
export function isPaneShown(paneOpen: boolean, view: MainView): boolean {
  return paneOpen && view === 'chat'
}
