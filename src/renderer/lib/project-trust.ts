// Consent before a Project's own config loads (FR-604..FR-619). The words and the rules live here
// once so the start dialog, the add and clone flows, the Project row, the chat header and Settings
// cannot drift.
import type { Repository, Session } from '../../shared/model'

/** Said wherever the developer is asked: what trusting a Project actually lets it do. */
export const TRUST_RISK_LINE =
  "This Project's own config (MCP servers, hooks and extensions kept in its folder) can run programs on your computer when a Session starts."

export const TRUST_DEFAULT_LINE = 'Projects start untrusted: Sessions run without Project config until you trust the Project.'

export const TRUST_FORK_LINE = "A pull request branch from a fork can't be trusted: its Session never loads Project config."

/** The short reason shown beside the notice on a fork branch, where `title` alone is invisible to touch and screen readers. */
export const TRUST_FORK_REASON = 'Fork branch: Project config stays off'

export const TRUST_APPLIES_LINE = 'A change applies to Sessions launched afterwards, not to Sessions already running.'

/** The Project row's small status for an untrusted Project; its text, not its colour, carries the meaning. */
export const TRUST_ROW_STATUS = 'Not trusted'

export const TRUST_ROW_STATUS_DETAIL = "Project config isn't loaded for new Sessions."

export const TRUST_NOTICE = "Project config isn't loaded"

/** Absent reads as untrusted: only an explicit decision from the developer trusts a Project. */
export function isProjectTrusted(repository: Pick<Repository, 'trusted'> | null | undefined): boolean {
  return repository?.trusted === true
}

/**
 * The chat header's notice for a Session that does not load Project config (FR-609): `canTrust` is
 * false on a fork branch, which trust cannot lift. Null when config loads, and for the Personal
 * Agent, which has no Project.
 */
export function projectConfigNoticeFor(
  session: Pick<Session, 'kind' | 'branchUntrusted'>,
  repository: Pick<Repository, 'trusted'> | undefined
): { canTrust: boolean } | null {
  if (session.kind === 'personal' || !repository) return null
  if (session.branchUntrusted === true) return { canTrust: false }
  return isProjectTrusted(repository) ? null : { canTrust: true }
}
