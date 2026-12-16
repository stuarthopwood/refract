import * as React from 'react'
import type { TranscriptItem } from '../../../shared/model'
import { mergeVoiceTurns } from '@/state/voiceTurns'
import { useVoiceStore } from '@/state/voice-store'
import { liveNoticeItem } from './liveEndedNotice'

/** The Session's OMP items with its spoken Live turns and Live notices interleaved by time; with none of either, the same array. */
export function useVoiceMergedItems(sessionId: string, items: TranscriptItem[]): TranscriptItem[] {
  const turns = useVoiceStore((state) => state.voiceTurns[sessionId])
  const notices = useVoiceStore((state) => state.liveNotices[sessionId])
  return React.useMemo(
    () => mergeVoiceTurns(items, turns ?? [], (notices ?? []).map(({ notice, at }) => ({ at, item: liveNoticeItem(notice, at) }))),
    [items, turns, notices]
  )
}
