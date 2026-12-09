import type { TranscriptOp } from '../../shared/ipc'
import type { SessionStatus, TranscriptItem } from '../../shared/model'
import { emitConversationsChanged } from '../features/chat/conversationChanges'

export interface FirstMessageAnnouncer {
  /** `hadUserBefore` is whether the Session's transcript held a user message before these ops were applied. */
  onPatch(sessionId: string, hadUserBefore: boolean, ops: readonly TranscriptOp[]): void
  /** A fetched snapshot replaces the transcript. */
  onSnapshot(sessionId: string, items: readonly TranscriptItem[]): void
  onStatus(sessionId: string, status: SessionStatus): void
}

/**
 * Rust lists a Conversation only once its file holds a user message, so the first user message changes the list.
 * The patch can arrive before omp writes that line, so it only arms and the next settled status announces.
 * A reset without a user message disarms. A reset carrying the user message arms only when the Conversation was
 * seen empty first (`fresh`): opening an existing Conversation delivers the same shape with no signal of its own.
 */
export function createFirstMessageAnnouncer(announce: (sessionId: string) => void): FirstMessageAnnouncer {
  const armed = new Set<string>()
  const fresh = new Set<string>()
  const hasUser = (items: readonly TranscriptItem[]) => items.some((item) => item.kind === 'user')
  return {
    onPatch(sessionId, hadUserBefore, ops) {
      let has = hadUserBefore
      for (const op of ops) {
        if (op.op === 'reset') {
          const hadUser = has
          has = hasUser(op.items)
          if (!has) {
            armed.delete(sessionId)
            fresh.add(sessionId)
          } else if (fresh.delete(sessionId) && !hadUser) {
            armed.add(sessionId)
          }
        } else if (!has && op.item.kind === 'user') {
          has = true
          fresh.delete(sessionId)
          armed.add(sessionId)
        }
      }
    },
    onSnapshot(sessionId, items) {
      if (hasUser(items)) {
        fresh.delete(sessionId)
      } else {
        armed.delete(sessionId)
        fresh.add(sessionId)
      }
    },
    onStatus(sessionId, status) {
      if ((status === 'idle' || status === 'stopped') && armed.delete(sessionId)) announce(sessionId)
    }
  }
}

export const firstMessageAnnouncer = createFirstMessageAnnouncer(emitConversationsChanged)
