// #476 (FR-275): what a `sessions:cleanup-summary` event does in the renderer. Kept out of
// `init-stores.ts` so the rule "one quiet notice, none for a run with nothing to report" is tested directly.
import type { CleanupSummary } from '../../shared/session-cleanup'
import { summaryNotice } from '../features/session-cleanup/session-cleanup-model'
import { notifyQuiet } from './notify'
import { useSessionCleanupStore } from './session-cleanup-store'
import { useSessionsStore } from './sessions-store'

export function handleSessionCleanupSummary(summary: CleanupSummary): void {
  useSessionCleanupStore.getState().setLast(summary)
  // A run that archived or deleted changed the list; main also announces that, this only closes the gap.
  void useSessionsStore.getState().refresh()
  const text = summaryNotice(summary)
  if (text) notifyQuiet(text)
}
