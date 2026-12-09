// A Session's Conversations changed (created, switched or deleted): the header switcher and the Session row's
// nested list are separate views of the same files, so each tells the other when to re-read.
import type { TranscriptItem } from '../../../shared/model'

const listeners = new Set<(sessionId: string) => void>()

export function emitConversationsChanged(sessionId: string): void {
  for (const listener of [...listeners]) listener(sessionId)
}

/** Returns the unsubscribe function. */
export function subscribeConversationsChanged(listener: (sessionId: string) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Rust lists a Conversation only once it holds a message, so the first user message changes the list; later ones do not and cost no read. */
export function announceFirstMessage(sessionId: string, items: readonly TranscriptItem[]): void {
  if (!items.some((item) => item.kind === 'user')) emitConversationsChanged(sessionId)
}
