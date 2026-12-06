import { useChecklistStore } from './checklist-store'
import { useRightPaneStore } from './right-pane-store'
import { useSessionsStore } from './sessions-store'
import { frontSessionIdOf, useSplitStore } from './split-store'

type TreeSession = { id: string; parentSessionId?: string; directorTree?: boolean }

/** Names the shared list a Session reads: its tree root while that root is a Director (Away from Director included), else the Session itself. A change of key means the Session left a tree or joined one. */
export function checklistTreeKey(byId: ReadonlyMap<string, TreeSession>, id: string): string {
  const seen = new Set<string>()
  let root = byId.get(id)
  // A dangling or looping parent makes the Session a root, as the Rust walk does.
  while (root?.parentSessionId !== undefined && !seen.has(root.id)) {
    seen.add(root.id)
    const parent = byId.get(root.parentSessionId)
    if (parent === undefined) break
    root = parent
  }
  return root !== undefined && root.id !== id && root.directorTree === true ? root.id : id
}

/** Feeds `checklist:update` into the checklist store, opens the panel for an agent-created checklist, and hydrates whichever Session comes to the front. Returns the disposer. */
export function initChecklistSubscription(): () => void {
  const stopUpdates = window.refract.checklist.onUpdate((payload) => {
    // A payload the store rejected as stale must not open the panel.
    if (!useChecklistStore.getState().applyUpdate(payload)) return
    if (payload.opened !== true) return
    if (payload.sessionId !== frontSessionIdOf(useSplitStore.getState())) return
    // `openPanel` re-selects the tab and drops the document tab, so an already-open panel is left alone.
    if (useRightPaneStore.getState().openPanelIds.includes('checklist')) return
    useRightPaneStore.getState().openPanel('checklist', { focus: false })
  })

  // Host tools are registered while the agent launches, after a new front Session was first hydrated, so a refusal
  // would never reach the panel. A status change marks every launch and relaunch, so refetch then.
  const frontStatus = (): string => {
    const front = frontSessionIdOf(useSplitStore.getState())
    return `${front}:${useSessionsStore.getState().sessions.find((session) => session.id === front)?.status}`
  }
  let hydrated: string | null = null
  // Recorded with every fetch, so a front change is not refetched again by the status subscription.
  let lastStatus = frontStatus()
  const hydrateFront = (): void => {
    const front = frontSessionIdOf(useSplitStore.getState())
    if (front === hydrated) return
    hydrated = front
    lastStatus = frontStatus()
    if (front !== null) void useChecklistStore.getState().hydrate(front)
  }
  const stopSplit = useSplitStore.subscribe(hydrateFront)
  hydrateFront()

  const stopStatus = useSessionsStore.subscribe(() => {
    const status = frontStatus()
    if (status === lastStatus) return
    lastStatus = status
    const front = frontSessionIdOf(useSplitStore.getState())
    if (front !== null) void useChecklistStore.getState().hydrate(front)
  })
  // A Session that held the shared list and no longer reads it must not keep showing it: its Director left
  // Director mode, or it was re-parented.
  const stopTree = useSessionsStore.subscribe((state, previous) => {
    if (state.sessions === previous.sessions) return
    const now = new Map(state.sessions.map((session) => [session.id, session]))
    const before = new Map(previous.sessions.map((session) => [session.id, session]))
    for (const id of Object.keys(useChecklistStore.getState().bySession)) {
      // A Session that is gone is pruned elsewhere; there is nothing to refetch for it.
      if (now.has(id) && checklistTreeKey(before, id) !== checklistTreeKey(now, id)) void useChecklistStore.getState().refetchOwn(id)
    }
  })
  return () => {
    stopUpdates()
    stopSplit()
    stopStatus()
    stopTree()
  }
}
