// The Open PR form's rules, apart from the components so they are testable without a render.
import type { HeadCommit } from '../../../../shared/ipc-git-changes'

/** The fields of the Open PR form. */
export interface PullRequestForm {
  title: string
  body: string
  draft: boolean
}

/** A pull request that exists for a branch: the readout's, or the one just made. */
export interface PullRequestLink {
  number: number
  url: string
}

/** Draft starts on so a new pull request never asks for review by surprise. */
export const EMPTY_FORM: PullRequestForm = { title: '', body: '', draft: true }

/** HEAD's message fills only the untouched initial form: any edit makes a new object, so a late read never overwrites typed text. */
export function withHeadCommit(current: PullRequestForm, head: Pick<HeadCommit, 'subject' | 'body'>): PullRequestForm {
  return current === EMPTY_FORM ? { ...current, title: head.subject, body: head.body } : current
}

export function isTitleBlank(form: PullRequestForm): boolean {
  return form.title.trim().length === 0
}

/** A request that is running, or a form with no title, never submits. */
export function canSubmitPullRequest(form: PullRequestForm, busy: boolean): boolean {
  return !busy && !isTitleBlank(form)
}

/** The readout's pull request wins; a just-created one counts only for the Session that made it. */
export function pullRequestLink(
  readout: PullRequestLink | null,
  created: (PullRequestLink & { sessionId: string }) | null,
  sessionId: string
): PullRequestLink | null {
  return readout ?? (created?.sessionId === sessionId ? created : null)
}

/** Only a link that appears after mount takes focus, and only from the pull request just made here or from nothing (focus on the page body): never from a field the developer moved to. */
export function shouldFocusLink(hadLink: boolean, hasLink: boolean, createdHere: boolean, active: Element | null, body: Element): boolean {
  if (hadLink || !hasLink) return false
  return createdHere || !active || active === body
}
