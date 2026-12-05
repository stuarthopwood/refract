import { notifyPersistentError, useRepositoriesStore, useSessionsStore, useSplitStore } from '@/state'
import { frontSessionIdOf } from '@/state/split-store'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { focusSessionPane } from '@/lib/focus'
import { announceQuickCreateFallback } from './quickCreateFallback'
import { createdSessionAnnouncement } from './createdSessionAnnouncement'
import { requestProjectSessionStart } from './startSessionRequest'

/** Id of the Session in the focused pane (the only pane when not split), or null with no panes. */
export function focusedPaneSessionId(): string | null {
  return frontSessionIdOf(useSplitStore.getState())
}

/** The focused pane's Project, or the only Project; undefined when ambiguous. */
export function focusedPaneRepository() {
  const frontSessionId = focusedPaneSessionId()
  const focusedSession = frontSessionId ? useSessionsStore.getState().sessions.find((session) => session.id === frontSessionId) : undefined
  const repositories = useRepositoriesStore.getState().repositories
  return focusedSession ? repositories.find((candidate) => candidate.id === focusedSession.repositoryId) : repositories.length === 1 ? repositories[0] : undefined
}

/** New session in the focused pane's repo (or the only repo); otherwise focuses the quick-create "+" rather than guess (#6). */
export function newSessionInFocusedPane(): void {
  const frontSessionId = focusedPaneSessionId()
  const currentSessions = useSessionsStore.getState().sessions
  const focusedSession = frontSessionId ? currentSessions.find((session) => session.id === frontSessionId) : undefined
  const repositories = useRepositoriesStore.getState().repositories
  const target = focusedSession
    ? repositories.find((candidate) => candidate.id === focusedSession.repositoryId)
    : repositories.length === 1
      ? repositories[0]
      : undefined
  const repository = target?.defaultBranch ? target : undefined

  if (!repository) {
    const plus = document.querySelector<HTMLElement>('[data-quick-create-session]')
    plus?.focus()
    if (document.activeElement !== plus) announceQuickCreateFallback()
    return
  }

  if (useSessionsStore.getState().creatingRepositoryIds.has(repository.id)) return
  requestProjectSessionStart(repository.id, () => createInFocusedPane(repository))
}

function createInFocusedPane(repository: { id: string; defaultBranch: string }): void {
  const origin = document.activeElement
  const originPaneContainer = origin?.closest('[data-session-pane]') ?? null

  // Announce immediately (worktree create takes seconds); a successful focus move stands in for a "created" announcement (#620).
  useChatAreaAnnouncer.getState().announce(`Creating session from ${repository.defaultBranch}`)
  void useSessionsStore
    .getState()
    .create(repository.id, repository.defaultBranch)
    .then((result) => {
      if (!result.ok) {
        notifyPersistentError(result.error.message)
        return
      }
      requestAnimationFrame(() => {
        const active = document.activeElement
        const stillHere =
          !active || active === document.body || !active.isConnected ||
          active === origin ||
          (originPaneContainer !== null && originPaneContainer.contains(active))
        if (!stillHere || !focusSessionPane(result.value.id)) {
          useChatAreaAnnouncer.getState().announce(createdSessionAnnouncement(result.value))
        }
      })
    })
    .catch((err: unknown) => {
      notifyPersistentError(err instanceof Error ? err.message : String(err))
    })
}
