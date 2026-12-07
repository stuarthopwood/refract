interface CommitReasonInput {
  hasSnapshot: boolean
  conflictCount: number
  stagedCount: number
  /** An amend can rewrite the message alone, so it needs nothing staged. */
  amending: boolean
  messageEmpty: boolean
}

/** Why the commit button does nothing, or null when it can run. */
export function commitDisabledReason({ hasSnapshot, conflictCount, stagedCount, amending, messageEmpty }: CommitReasonInput): string | null {
  if (!hasSnapshot) return 'Git status unavailable'
  if (conflictCount > 0) return 'Resolve conflicts first'
  if (stagedCount === 0 && !amending) return 'Nothing staged'
  if (messageEmpty) return 'Write a message'
  return null
}
