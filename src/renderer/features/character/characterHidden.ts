import { useSyncExternalStore } from 'react'

// Session-keyed and kept in memory only: Hide character is per pane and must not outlive the window.
let hiddenIds: ReadonlySet<string> = new Set()
const listeners = new Set<() => void>()

/** Calls `listener` after every hide or restore; returns the unsubscribe. */
export function subscribeCharacterHidden(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Hides or restores the character for one Session's pane. */
export function setCharacterHidden(sessionId: string, hidden: boolean): void {
  if (hiddenIds.has(sessionId) === hidden) return
  const next = new Set(hiddenIds)
  if (hidden) next.add(sessionId)
  else next.delete(sessionId)
  hiddenIds = next
  listeners.forEach((listener) => listener())
}

/** Whether the developer has hidden this Session's character. */
export function useCharacterHidden(sessionId: string): boolean {
  // The same snapshot serves the server render so a test sees the state it set.
  return useSyncExternalStore(subscribeCharacterHidden, () => hiddenIds.has(sessionId), () => hiddenIds.has(sessionId))
}
