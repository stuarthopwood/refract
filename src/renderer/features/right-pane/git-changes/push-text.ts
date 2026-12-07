// The Push button's words, apart from the component so the wording is testable without a render.
interface PushTextInput {
  branch: string
  /** A first push (no upstream), shown instead of a count. */
  hasUpstream: boolean
  ahead: number
  /** A rejected push or an amend of a pushed commit left a leased force push on offer. */
  forceOffered: boolean
  /** A push or a pull request is already running for this Session. */
  busy: boolean
}

const plural = (count: number): string => `${count} ${count === 1 ? 'commit' : 'commits'}`

export function pushLabel({ forceOffered, busy }: Pick<PushTextInput, 'forceOffered' | 'busy'>): string {
  if (busy) return 'Pushing…'
  return forceOffered ? 'Force push' : 'Push'
}

/** The accessible name, which carries the branch the visible label leaves out. */
export function pushAriaLabel({ branch, forceOffered }: Pick<PushTextInput, 'branch' | 'forceOffered'>): string {
  return forceOffered ? `Force push ${branch}` : `Push ${branch}`
}

/** The tooltip and the hidden description beside the button: what a press does now, or why it does nothing. */
export function pushDescription({ branch, hasUpstream, ahead, forceOffered, busy }: PushTextInput): string {
  if (busy) return 'A push or pull request is already running for this Session'
  if (forceOffered) return `A plain push of ${branch} would be rejected. Force push asks first, then replaces the remote branch.`
  if (!hasUpstream) return `Push ${branch} and set origin as its upstream`
  if (ahead > 0) return `Push ${plural(ahead)} on ${branch} to its upstream`
  return 'Nothing to push: this branch is level with its upstream'
}

export function pushAnnouncement(branch: string, forced: boolean): string {
  return forced ? `Force pushed ${branch}` : `Pushed ${branch}`
}
