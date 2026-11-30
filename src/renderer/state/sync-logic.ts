import type { PullDefaultResult, SessionSyncStatus, SyncBlockedReason } from '../../shared/ipc-session-sync'
import type { SessionStatus } from '../../shared/model'

/** Per-Session Pull state (#1169, FR-318 to FR-320); `behind` is `null` until a count succeeds, so nothing shows before then. */
export interface SyncEntry {
  behind: number | null
  defaultBranch: string | null
  onDefault: boolean
  /** What the last `syncStatus` said; `effectiveBlockedReason` refines it with live Session and Git state. */
  blockedReason: SyncBlockedReason | null
  pulling: boolean
  /** Set by a failed Pull; a failed background count stays silent and keeps the last good figure. */
  error: string | null
  /** The merge hit conflicts and was aborted; the worktree is clean again. */
  conflict: { files: string[]; defaultBranch: string } | null
}

export const EMPTY_SYNC_ENTRY: SyncEntry = {
  behind: null,
  defaultBranch: null,
  onDefault: false,
  blockedReason: null,
  pulling: false,
  error: null,
  conflict: null
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

/** Pull shows only when the branch has fallen behind a default branch it is not itself. */
export function pullVisible(entry: SyncEntry): boolean {
  return entry.behind !== null && entry.behind > 0 && !entry.onDefault
}

/**
 * A turn running outranks a dirty worktree, as in the Rust check. Both are read live: the Session status and the
 * Git changes snapshot move faster than the 5-minute count, so the reason never lingers after a turn ends or a commit.
 */
export function effectiveBlockedReason(input: {
  entryBlocked: SyncBlockedReason | null
  sessionStatus: SessionStatus | undefined
  /** Conflicted, staged and changed files; untracked ones do not block a merge. `null` while no snapshot is loaded. */
  trackedChanges: number | null
}): SyncBlockedReason | null {
  if (input.sessionStatus === 'working' || input.sessionStatus === 'needs-you') return 'turn-running'
  if (input.trackedChanges !== null) return input.trackedChanges > 0 ? 'dirty' : null
  return input.entryBlocked === 'dirty' ? 'dirty' : null
}

export function pullLabel(input: { behind: number; pulling: boolean }): string {
  return input.pulling ? 'Pulling…' : `Pull (${input.behind})`
}

const BLOCKED_TEXT: Record<SyncBlockedReason, string> = {
  'turn-running': 'The agent is working. Pull when its turn ends.',
  dirty: 'This worktree has uncommitted changes. Commit or discard them first.'
}

/** The reason Pull cannot run now, or `null`. Shared by the tooltip and the screen-reader description. */
export function pullDisabledReason(blockedReason: SyncBlockedReason | null): string | null {
  return blockedReason ? BLOCKED_TEXT[blockedReason] : null
}

/** `origin/<default>`, or a plain phrase while the default branch is unknown, so the text never reads "origin/the default branch". */
function defaultRef(defaultBranch: string | null): string {
  return defaultBranch ? `origin/${defaultBranch}` : "the default branch's remote"
}

export function pullTooltip(input: { behind: number; defaultBranch: string | null; blockedReason: SyncBlockedReason | null }): string {
  const action = `Merge ${plural(input.behind, 'new commit')} from ${defaultRef(input.defaultBranch)} into this branch.`
  const reason = pullDisabledReason(input.blockedReason)
  return reason ? `${action} ${reason}` : action
}

/** The button's accessible name: the visible "Pull (n)" first, then what it does. */
export function pullAriaLabel(input: { behind: number; defaultBranch: string | null; branch: string }): string {
  return `Pull (${input.behind}): merge ${plural(input.behind, 'commit')} from ${defaultRef(input.defaultBranch)} into ${input.branch}`
}

export function pullStartAnnouncement(defaultBranch: string | null): string {
  return `Pulling ${defaultRef(defaultBranch)}…`
}

export function conflictNoticeText(files: readonly string[], defaultBranch: string): string {
  return `Merging origin/${defaultBranch} hit conflicts in ${plural(files.length, 'file')} and was aborted: ${files.join(', ')}.`
}

/** Sent to the agent by **Ask the agent to merge**; the abort left the worktree clean, so the agent starts the merge itself. */
export function buildMergePrompt(defaultBranch: string, files: readonly string[]): string {
  const hint = files.length > 0 ? ` A merge by Refract hit conflicts in ${files.join(', ')} and was aborted.` : ''
  return `Merge origin/${defaultBranch} into this branch and resolve any conflicts, keeping the intent of both sides.${hint} Run the project's checks when done.`
}

/** The result sentence for the live region; a conflict is announced by its own notice, so it returns `null`. */
export function pullAnnouncement(result: PullDefaultResult): string | null {
  switch (result.status) {
    case 'merged':
      return result.mode === 'fast-forward'
        ? `Fast-forwarded ${plural(result.commits, 'commit')} from origin/${result.defaultBranch}`
        : `Merged ${plural(result.commits, 'commit')} from origin/${result.defaultBranch}`
    case 'up-to-date':
      return `Already up to date with origin/${result.defaultBranch}`
    case 'blocked':
      return `Pull blocked. ${BLOCKED_TEXT[result.reason]}`
    case 'conflict':
      return null
  }
}

export function entryAfterStatus(previous: SyncEntry, status: SessionSyncStatus): SyncEntry {
  // A failed count (`behind: null`) keeps the last good figure rather than hiding a button that was right a minute ago.
  return {
    ...previous,
    behind: status.behind ?? previous.behind,
    defaultBranch: status.defaultBranch,
    onDefault: status.onDefault,
    blockedReason: status.blockedReason
  }
}

export function entryAfterPull(previous: SyncEntry, result: PullDefaultResult): SyncEntry {
  const base: SyncEntry = { ...previous, pulling: false, error: null, conflict: null }
  switch (result.status) {
    case 'merged':
    case 'up-to-date':
      return { ...base, behind: 0, defaultBranch: result.defaultBranch, blockedReason: null }
    case 'conflict':
      return { ...base, defaultBranch: result.defaultBranch, conflict: { files: result.files, defaultBranch: result.defaultBranch } }
    case 'blocked':
      return { ...base, defaultBranch: result.defaultBranch, blockedReason: result.reason }
  }
}

export function entryAfterPullError(previous: SyncEntry, message: string): SyncEntry {
  return { ...previous, pulling: false, conflict: null, error: message }
}
