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
 * The patch can arrive before omp writes that line, so it only arms and the next settled status announces,
 * when the turn has ended and the file has landed. A reset without a user message is a new or emptied Conversation
 * and disarms; one with a user message may be this turn's own snapshot, so it keeps the arming.
 */
export function createFirstMessageAnnouncer(announce: (sessionId: string) => void): FirstMessageAnnouncer {
  const armed = new Set<string>()
  const hasUser = (items: readonly TranscriptItem[]) => items.some((item) => item.kind === 'user')
  return {
    onPatch(sessionId, hadUserBefore, ops) {
      let has = hadUserBefore
      for (const op of ops) {
        if (op.op === 'reset') {
          has = hasUser(op.items)
          if (!has) armed.delete(sessionId)
        } else if (!has && op.item.kind === 'user') {
          has = true
          armed.add(sessionId)
        }
      }
    },
    onSnapshot(sessionId, items) {
      if (!hasUser(items)) armed.delete(sessionId)
    },
    onStatus(sessionId, status) {
      if ((status === 'idle' || status === 'stopped') && armed.delete(sessionId)) announce(sessionId)
    }
  }
}

export const firstMessageAnnouncer = createFirstMessageAnnouncer(emitConversationsChanged)
