import type { TranscriptItem } from '../../../shared/model'
import type { VoiceLiveNotice } from '../../../shared/ipc-voice'

export type LiveEndedNotice = Extract<TranscriptItem, { kind: 'notice' }>

/** The chat notice for a Live conversation the backend ended: info for an idle close, a warning for a limit; it carries no action. */
export function liveEndedNotice(notice: VoiceLiveNotice, at: number): LiveEndedNotice {
  return {
    kind: 'notice',
    id: `live-ended:${notice.sessionId}:${at}`,
    level: notice.kind === 'limit' ? 'warning' : 'info',
    text: `Live conversation ended: ${notice.message}`
  }
}
