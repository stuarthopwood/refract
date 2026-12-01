interface FocusCandidate {
  isConnected: boolean
}

/** Triage when it is mounted, else the row's dismiss button, else `null`; Triage is hidden when nothing can be stopped. */
export function pickMemoryFocusTarget<T extends FocusCandidate>({ triage, dismiss }: { triage: T | null; dismiss: T | null }): T | null {
  if (triage?.isConnected) return triage
  if (dismiss?.isConnected) return dismiss
  return null
}
