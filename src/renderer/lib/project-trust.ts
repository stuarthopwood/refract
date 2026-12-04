// Consent before a Project's own agent configuration loads (FR-604..FR-607). The words and the
// rules live here once so the start dialog, the add and clone flows and Settings cannot drift.
import type { Repository } from '../../shared/model'

/** Said wherever the developer is asked: what trusting a Project actually lets it do. */
export const TRUST_RISK_LINE =
  "This project's own agent configuration (MCP servers, hooks and extensions kept in its folder) can run programs on your computer when a Session starts."

export const TRUST_DEFAULT_LINE = 'Projects start untrusted: Sessions run without that configuration until you trust the project.'

export const TRUST_FORK_LINE = "A pull request branch from a fork can't be trusted: its Session never loads the project's agent configuration."

export const TRUST_APPLIES_LINE = 'A change applies to Sessions launched afterwards, not to Sessions already running.'

/** Absent reads as untrusted: only an explicit decision from the developer trusts a Project. */
export function isProjectTrusted(repository: Pick<Repository, 'trusted'> | null | undefined): boolean {
  return repository?.trusted === true
}

export type StartPrompt = 'none' | 'fork' | 'untrusted-project'

/**
 * What to ask before a Session starts on a pull request branch. A fork comes first because trust
 * cannot lift it; an unverifiable pull request is treated as a fork by the caller.
 */
export function startPromptFor({ isFork, projectTrusted }: { isFork: boolean; projectTrusted: boolean }): StartPrompt {
  if (isFork) return 'fork'
  return projectTrusted ? 'none' : 'untrusted-project'
}
