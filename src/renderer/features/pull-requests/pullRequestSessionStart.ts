import { findExistingSession, type ItemRef } from '@/features/sessions/startSessionFromItem'
import { requestProjectSessionStart, requestSessionFromItem } from '@/features/sessions/startSessionRequest'

interface PullRequestStartHandlers {
  /** Shows the fork warning; its confirm starts the Session itself. */
  warnFork(): void
  start(): void | Promise<void>
}

/**
 * The "New session" click on a pull request detail. An open Session is offered first, a fork gets its own
 * warning (it never loads Project config, so trust is not asked), and every other start waits behind the
 * Project trust prompt (FR-605).
 */
export function requestPullRequestSession(ref: ItemRef, isFork: boolean, { warnFork, start }: PullRequestStartHandlers): void {
  if (findExistingSession(ref)) {
    void requestSessionFromItem(ref)
    return
  }
  if (isFork) {
    warnFork()
    return
  }
  requestProjectSessionStart(ref.repositoryId, start)
}
