import type { TranscriptItem } from '../../../shared/model'
import type { VoiceLiveNotice } from '../../../shared/ipc-voice'

export type LiveNoticeItem = Extract<TranscriptItem, { kind: 'notice' }>

/** Id prefix of the ended notice, which the transcript row reads to stay quiet. */
export const LIVE_ENDED_ID_PREFIX = 'live-ended:'

/** The chat notice for a Live conversation the backend ended: info for an idle close, a warning for a limit; it carries no action. */
export function liveEndedNotice(notice: VoiceLiveNotice, at: number): LiveNoticeItem {
  return {
    kind: 'notice',
    id: `${LIVE_ENDED_ID_PREFIX}${notice.sessionId}:${at}`,
    level: notice.kind === 'limit' ? 'warning' : 'info',
    text: `Live conversation ended: ${notice.message}`
  }
}

/** The chat notice for any backend Live notice; a dropped-audio one leaves the run going, so it reads as a plain warning. */
export function liveNoticeItem(notice: VoiceLiveNotice, at: number): LiveNoticeItem {
  if (notice.kind !== 'playback-dropped') return liveEndedNotice(notice, at)
  return { kind: 'notice', id: `live-dropped:${notice.sessionId}:${at}`, level: 'warning', text: 'Some Live audio was dropped.' }
}
