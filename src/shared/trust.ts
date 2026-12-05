// Consent fields for a Project's own agent configuration (FR-604). Kept apart from `model.ts`,
// which sits at its line cap; `Repository` and `SessionBase` extend these.

export interface ProjectTrustFields {
  // The developer agreed to load this Project's agent configuration at Session start; absent means untrusted.
  trusted?: boolean;
}

export interface SessionTrustFields {
  /** Started from a fork pull request branch: its agent configuration never loads, whatever the Project's trust. */
  branchUntrusted?: boolean;
}
