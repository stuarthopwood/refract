import * as React from 'react'
import { isMotionReduced } from '@/lib/reducedMotion'
import { useSettingsStore } from '@/state/settings-store'
import { frontSessionIdOf, useSplitStore } from '@/state/split-store'
import { useVoiceStore } from '@/state/voice-store'
import { chordFromSetting } from './voiceChord'
import { ListeningStatus, VoiceErrorAlert } from './ListeningStatus'
import { MicButton } from './MicButton'
import {
  ANNOUNCE_INSERTED,
  ANNOUNCE_LISTENING,
  ANNOUNCE_TRANSCRIBING,
  createAnnouncementDeduper,
  createProgressThrottle,
  downloadAnnouncement,
  outcomeAnnouncement,
  percentOf,
  voiceMessageFor
} from './voiceMessages'

export interface ComposerVoiceViewProps {
  enabled: boolean
  chord: string[]
  /** The phase of a recording that belongs to this Session's composer, else null. */
  phase: 'listening' | 'transcribing' | null
  elapsedMs: number
  motionReduced: boolean
  /** Set on the focused Session's composer only. */
  errorCode: string | null
  downloadPercent: number | null
  retryBusy: boolean
  onStart: () => void
  onStop: () => void
  onCancel: () => void
  onErrorAction: () => void
}

/** Renders nothing while voice is off, so a Session without it keeps its footer unchanged. */
export function ComposerVoiceView(props: ComposerVoiceViewProps) {
  const errorHandoff = React.useRef<HTMLElement | null>(null)
  if (!props.enabled) return null
  return (
    <>
      <MicButton chord={props.chord} listening={props.phase === 'listening'} onStart={props.onStart} onStop={props.onStop} onCancel={props.onCancel} />
      {props.phase && <ListeningStatus phase={props.phase} elapsedMs={props.elapsedMs} motionReduced={props.motionReduced} />}
      {props.downloadPercent !== null && <span className="text-xs text-muted-foreground tabular-nums">Downloading voice model {props.downloadPercent}%</span>}
      {props.errorCode && <VoiceErrorAlert code={props.errorCode} onAction={props.onErrorAction} retryBusy={props.retryBusy} handoffTo={errorHandoff} />}
    </>
  )
}

// A download-side failure retries the download; every other retry starts a new recording.
const DOWNLOAD_RETRY_CODES: Record<string, true> = { network: true, 'insufficient-space': true }

/** One announcement at a time into the polite region; a repeat of the same text is not re-read. */
function useAnnouncer(): [string, (text: string) => void] {
  const [text, setText] = React.useState('')
  const dedupe = React.useRef(createAnnouncementDeduper())
  const announce = React.useCallback((next: string) => {
    const fresh = dedupe.current(next)
    if (fresh !== null) setText(fresh)
  }, [])
  return [text, announce]
}

/** Mounted in each composer footer. The recording shows on the recording Session's composer; errors and download progress on the focused one. */
export function ComposerVoice({ sessionId }: { sessionId: string }) {
  const enabled = useSettingsStore((s) => s.settings.voiceInputEnabled === true)
  const key = useSettingsStore((s) => s.settings.voicePushToTalkKey ?? '')
  const available = useVoiceStore((s) => s.available)
  const recording = useVoiceStore((s) => s.status?.recording ?? null)
  const progress = useVoiceStore((s) => s.progress)
  const lastError = useVoiceStore((s) => s.lastError)
  const terminal = useVoiceStore((s) => s.terminal)
  const focused = useSplitStore((s) => frontSessionIdOf(s) === sessionId)
  const [announcement, announce] = useAnnouncer()

  const phase = recording?.sessionId === sessionId ? recording.phase : null
  const startedAt = recording?.sessionId === sessionId ? recording.startedAt : 0
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (phase !== 'listening') return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [phase])

  // A release before the backend accepted the start must wait for it, as the chord path does.
  const pending = React.useRef<Promise<boolean>>(Promise.resolve(false))
  const onStart = React.useCallback(() => {
    pending.current = useVoiceStore.getState().startRecording(sessionId)
  }, [sessionId])
  const onStop = React.useCallback(() => {
    void pending.current.then((started) => { if (started) void useVoiceStore.getState().stopRecording() })
  }, [])
  const onCancel = React.useCallback(() => {
    void pending.current.then((started) => { if (started) void useVoiceStore.getState().cancelRecording() })
  }, [])
  // Keyboard toggle: the recording already exists, so there is no start to wait for.
  const onToggle = phase === 'listening' ? () => void useVoiceStore.getState().stopRecording() : onStart

  React.useEffect(() => {
    if (phase) announce(phase === 'listening' ? ANNOUNCE_LISTENING : ANNOUNCE_TRANSCRIBING)
  }, [phase, announce])

  const seenSeq = React.useRef(terminal?.seq ?? 0)
  React.useEffect(() => {
    if (!terminal || terminal.seq === seenSeq.current) return
    seenSeq.current = terminal.seq
    if (terminal.kind === 'transcript' && terminal.payload.sessionId === sessionId) announce(ANNOUNCE_INSERTED)
    else if (terminal.kind === 'outcome' && terminal.payload.sessionId === sessionId) announce(outcomeAnnouncement(terminal.payload.kind))
  }, [terminal, sessionId, announce])

  const downloadPercent = focused && progress ? percentOf(progress.downloadedBytes, progress.totalBytes) : null
  const throttle = React.useRef(createProgressThrottle())
  React.useEffect(() => {
    if (downloadPercent === null) return
    const bucket = throttle.current(downloadPercent)
    if (bucket !== null) announce(downloadAnnouncement(bucket))
  }, [downloadPercent, announce])

  if (!enabled || !available) return null
  const errorCode = focused && lastError ? lastError.code : null
  const onErrorAction = () => {
    const store = useVoiceStore.getState()
    const { action } = voiceMessageFor(lastError?.code ?? 'internal')
    if (action === 'dismiss') store.clearError()
    else if (action === 'download' || DOWNLOAD_RETRY_CODES[lastError?.code ?? '']) void store.download()
    else onStart()
  }
  return (
    <>
      <ComposerVoiceView
        enabled
        chord={chordFromSetting(key) as string[]}
        phase={phase}
        elapsedMs={Math.max(0, now - startedAt)}
        motionReduced={isMotionReduced()}
        errorCode={errorCode}
        downloadPercent={downloadPercent}
        retryBusy={false}
        onStart={phase === 'listening' ? onToggle : onStart}
        onStop={phase === 'listening' ? onToggle : onStop}
        onCancel={onCancel}
        onErrorAction={onErrorAction}
      />
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </>
  )
}
