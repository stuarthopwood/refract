import { useEffect } from 'react'
import { useGitChangesStore } from '@/state'
import { useDocumentTabsStore } from '@/state/document-tabs-store'
import { useDiffTabRetarget } from '../right-pane/git-changes/useDiffTabRetarget'
import { useGitChangesWatch } from '../right-pane/git-changes/useGitChangesWatch'
import { syncDiffTabLiveness } from './diff-liveness'
import { snapshotForDiffTabs } from './diff-snapshot-selector'

// Joined ids give the selector a stable string, so the dead-flag writes this hook makes do not re-run it.
const DIFF_TAB_ID_SEPARATOR = '\n'

/**
 * A diff tab that is not active has no mounted view, so its view cannot notice the file left every group (#2075 FR-012).
 * The shell runs this for the whole Session: it holds the watcher, keeps the snapshot loaded, and moves or kills every open diff tab.
 */
export function useDiffTabLiveness(sessionId: string | null): void {
  const diffTabIds = useDocumentTabsStore((s) => (sessionId ? (s.bySession[sessionId]?.tabs ?? []).filter((tab) => tab.kind === 'diff').map((tab) => tab.id).join(DIFF_TAB_ID_SEPARATOR) : ''))
  const hasDiffTab = diffTabIds !== ''
  const snapshot = useGitChangesStore((s) => snapshotForDiffTabs(s.bySession, sessionId, hasDiffTab))

  useGitChangesWatch(hasDiffTab ? sessionId : null)
  useEffect(() => {
    if (hasDiffTab && sessionId) void useGitChangesStore.getState().load(sessionId)
  }, [hasDiffTab, sessionId])
  useDiffTabRetarget(hasDiffTab ? sessionId : null, snapshot)
  useEffect(() => {
    if (sessionId && snapshot) syncDiffTabLiveness(sessionId, snapshot)
  }, [sessionId, snapshot, diffTabIds])
}
