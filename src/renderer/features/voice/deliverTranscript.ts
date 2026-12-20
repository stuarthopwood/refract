import { useEffect } from 'react'
import { useDraftStore } from '@/state/draft-store'
import { useSessionsStore } from '@/state/sessions-store'
import { useSettingsStore } from '@/state/settings-store'
import { useVoiceStore } from '@/state/voice-store'
import type { VoiceTranscript } from '../../../shared/ipc-voice'
import { composerFor, sendFromComposer } from '../chat/composerSend'
import { cleanTranscript } from './cleanTranscript'

/** Puts a transcript into its originating Session's draft at the caret, and sends it when "Send when recording stops" is on. */
export async function deliverTranscript({ sessionId, text }: VoiceTranscript): Promise<void> {
  // A Session deleted while it was transcribing has nowhere to put the text.
  if (!useSessionsStore.getState().sessions.some((session) => session.id === sessionId)) return
  const cleaned = cleanTranscript(text)
  if (cleaned === '') return
  const drafts = useDraftStore.getState()
  const composer = composerFor(sessionId)
  const end = (drafts.bySession[sessionId]?.text ?? '').length
  const caret = drafts.insertText(sessionId, composer?.selection() ?? { start: end, end }, cleaned)
  composer?.restoreCaret(caret)
  if (!useSettingsStore.getState().settings.voiceSendOnRelease) return
  // The composer's own render still holds the old draft, so the new text goes in explicitly.
  await sendFromComposer(sessionId, useDraftStore.getState().bySession[sessionId]?.text ?? '')
}

/** Delivers each transcript once, keyed on the terminal `seq`; returns the disposer. */
export function startTranscriptDelivery(): () => void {
  let seen = useVoiceStore.getState().terminal?.seq ?? 0
  return useVoiceStore.subscribe(({ terminal }) => {
    if (!terminal || terminal.seq === seen) return
    seen = terminal.seq
    if (terminal.kind === 'transcript') void deliverTranscript(terminal.payload)
  })
}

/** Mounted once in the app shell. */
export function useTranscriptDelivery(): void {
  useEffect(() => startTranscriptDelivery(), [])
}
