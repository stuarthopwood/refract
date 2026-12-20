import * as React from 'react'
import { isMotionReduced } from '@/lib/reducedMotion'
import { useSessionsStore } from '@/state/sessions-store'
import { resolveRecordingStyle, useSettingsStore } from '@/state/settings-store'
import { frontSessionIdOf, useSplitStore } from '@/state/split-store'
import { useViewStore } from '@/state/view-store'
import { selectDictationError, useVoiceStore } from '@/state/voice-store'
import { effectiveProvider, useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { failureDetailLine, geminiFailureText, type FailureDetail } from '../settings/gemini-voice-text'
import type { Settings, VoiceRecordingStyle } from '../../../shared/model'
import { createClickToggle } from './clickToggle'
import { chordDisplay } from './voiceChord'
import { liveEndAnnouncement, liveViewOf, LiveControls, type LiveControlsProps } from './LiveControls'
import { ListeningStatus, VoiceErrorAlert } from './ListeningStatus'
import { MicButton } from './MicButton'
import { createSpeechAnnouncer, speakMessageFor } from './speakMessages'
import { composerOf, SpeakingStatus, type SpeakingStatusProps } from './SpeakingStatus'
import {
  ANNOUNCE_INSERTED,
  ANNOUNCE_LISTENING,
  ANNOUNCE_LIVE_ENDED,
  ANNOUNCE_TRANSCRIBING,
  createAnnouncementDeduper,
  createDownloadAnnouncer,
  outcomeAnnouncement,
  percentOf,
  voiceMessageFor
} from './voiceMessages'

/** The model, status and reason line of a failure, or null when there is no failure or none is known. */
export function detailLineOf(error: FailureDetail | null | undefined): string | null {
  return error ? failureDetailLine(error) : null
}

export interface ComposerVoiceViewProps {
  enabled: boolean
  chord: string[]
  /** Click: press to start and again to stop. Hold: record while the button is held. */
  recordingStyle: VoiceRecordingStyle
  /** The phase of a recording that belongs to this Session's composer, else null. */
  phase: 'listening' | 'transcribing' | null
  elapsedMs: number
  motionReduced: boolean
  /** Set on the focused Session's composer only. */
  errorCode: string | null
  /** The backend's message for `errorCode`; a Gemini failure shows it as given, with the model, status and Google's reason. */
  errorMessage?: string | null
  /** The model, status and Google's reason for `errorCode` as one line; null when none is known. */
  errorDetail?: string | null
  downloadPercent: number | null
  onStart: () => void
  onStop: () => void
  onCancel: () => void
  onErrorAction: () => void
  /** Set only when a saved key lets the local-model failure offer Use Gemini. */
  onUseGemini?: () => void
  /** False when no local speech model is downloaded, so a Gemini error offers Download model instead of "Use local this time". */
  localModelReady?: boolean
  /** Set on a Personal Agent composer while spoken replies are on; independent of dictation. */
  speech?: SpeakingStatusProps
  /** Set on a Personal Agent composer while voice is on: Start/End, the engine in force and the Live failure. */
  live?: LiveControlsProps
}

/** Renders nothing while voice is off, so a Session without it keeps its footer unchanged. */
export function ComposerVoiceView(props: ComposerVoiceViewProps) {
  const errorHandoff = React.useRef<HTMLElement | null>(null)
  if (!props.enabled && !props.speech && !props.live) return null
  return (
    <>
      {props.enabled && (
        <>
          <MicButton
            chord={props.chord}
            listening={props.phase === 'listening'}
            recordingStyle={props.recordingStyle}
            onStart={props.onStart}
            onStop={props.onStop}
            onCancel={props.onCancel}
          />
          {props.phase && <ListeningStatus phase={props.phase} elapsedMs={props.elapsedMs} motionReduced={props.motionReduced} />}
          {props.downloadPercent !== null && <span className="text-xs text-muted-foreground tabular-nums">Downloading voice model {props.downloadPercent}%</span>}
          {props.errorCode && (
            <VoiceErrorAlert
              code={props.errorCode}
              message={props.errorMessage ?? null}
              detail={props.errorDetail ?? null}
              onAction={props.onErrorAction}
              onUseGemini={props.onUseGemini}
              localModelReady={props.localModelReady}
              handoffTo={errorHandoff}
            />
          )}
        </>
      )}
      {props.speech && <SpeakingStatus {...props.speech} />}
      {props.live && <LiveControls {...props.live} />}
    </>
  )
}

// A download-side failure retries the download; every other retry starts a new recording.
const DOWNLOAD_RETRY_CODES: Record<string, true> = { network: true, 'insufficient-space': true }

/** Whether the mic shows: Gemini hides it only once the key is known to be missing; an unread or failed key read keeps it so the start surfaces the real error. Local always shows (a press without the model offers Download model). */
export function dictationMicAvailable(settings: Settings, keySet: boolean | null): boolean {
  return !(effectiveProvider(settings, keySet === true, 'dictation') === 'gemini' && keySet === false)
}

/** "Use local this time" for Dictation: retries the start once with Local at once, and the saved provider is untouched. Focus moves to the composer before the alert, and its button, go. */
export async function chooseLocalForDictation(from: Element | null, sessionId: string): Promise<boolean> {
  composerOf(from)?.focus()
  useVoiceStore.getState().clearError()
  return useVoiceStore.getState().startRecording(sessionId, true)
}

/** "Use Gemini" for Dictation: saves Gemini as the provider, then re-runs the start. Focus lands on the mic before the alert, and its button, go; a refused save changes nothing. */
export async function chooseGeminiForDictation(from: Element | null, sessionId: string): Promise<boolean> {
  if (!(await useVoiceGeminiStore.getState().setProvider('dictation', 'gemini'))) return false
  const mic = from?.closest('[data-session-pane]')?.querySelector<HTMLElement>('button[aria-label^="Dictate"]')
  if (mic) mic.focus()
  else composerOf(from)?.focus()
  useVoiceStore.getState().clearError()
  return useVoiceStore.getState().startRecording(sessionId)
}

/** "Use local this time" for Spoken replies: the newest failed reply is spoken locally once. */
export function chooseLocalForReplies(from: Element | null): void {
  composerOf(from)?.focus()
  void useVoiceStore.getState().speakLocalOnce()
}

/** One announcement at a time into the polite region; a repeat of the same text is not re-read. */
function useAnnouncer(): [string, (text: string) => void, (percent: number | null) => void, (text: string) => void] {
  const [text, setText] = React.useState('')
  const dedupe = React.useRef(createAnnouncementDeduper())
  const download = React.useRef(createDownloadAnnouncer(dedupe.current))
  const flip = React.useRef(false)
  const announce = React.useCallback((next: string) => {
    const fresh = dedupe.current(next)
    if (fresh !== null) setText(fresh)
  }, [])
  const announceDownload = React.useCallback((percent: number | null) => {
    const fresh = download.current(percent)
    if (fresh !== null) setText(fresh)
  }, [])
  // "Speaking" is heard again for every reply, so the text alternates a zero-width suffix to count as a change.
  const announceAgain = React.useCallback((next: string) => {
    flip.current = !flip.current
    dedupe.current.reset()
    setText(flip.current ? `${next}\u200b` : next)
  }, [])
  return [text, announce, announceDownload, announceAgain]
}

/** Mounted in each composer footer. The recording shows on the recording Session's composer; errors and download progress on the focused one. */
export function ComposerVoice({ sessionId }: { sessionId: string }) {
  const enabled = useSettingsStore((s) => s.settings.voiceInputEnabled === true)
  const repliesEnabled = useSettingsStore((s) => s.settings.voiceRepliesEnabled === true)
  const key = useSettingsStore((s) => s.settings.voicePushToTalkKey ?? '')
  const recordingStyleSetting = useSettingsStore((s) => resolveRecordingStyle(s.settings))
  const available = useVoiceStore((s) => s.available)
  const recording = useVoiceStore((s) => s.status?.recording ?? null)
  const progress = useVoiceStore((s) => s.progress)
  const lastError = useVoiceStore(selectDictationError)
  const terminal = useVoiceStore((s) => s.terminal)
  const speaking = useVoiceStore((s) => s.speaking)
  const speakError = useVoiceStore((s) => s.speakError)
  const replyCapped = useVoiceStore((s) => s.replyCapped)
  const stopRequests = useVoiceStore((s) => s.stopRequests)
  const personal = useSessionsStore((s) => s.sessions.find((session) => session.id === sessionId)?.kind === 'personal')
  const focused = useSplitStore((s) => frontSessionIdOf(s) === sessionId)
  const [announcement, announce, announceDownload, announceAgain] = useAnnouncer()
  const live = useVoiceStore((s) => s.live)
  const liveError = useVoiceStore((s) => s.liveError)
  const liveNotices = useVoiceStore((s) => s.liveNotices[sessionId])
  const liveStartedAt = useVoiceStore((s) => s.liveStartedAt)
  const [localOnce, setLocalOnce] = React.useState(false)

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
  // Click style: one toggle for button, Space/Enter and the retry, so a press during the pending start queues a single stop.
  const phaseRef = React.useRef(phase)
  phaseRef.current = phase
  const clickToggle = React.useMemo(
    () =>
      createClickToggle({
        start: () => {
          onStart()
          return pending.current
        },
        stop: () => void useVoiceStore.getState().stopRecording(),
        phase: () => phaseRef.current
      }),
    [onStart]
  )
  // A style change applies from the next recording, so a running one keeps the style it began with.
  const styleRef = React.useRef(recordingStyleSetting)
  if (phase === null) styleRef.current = recordingStyleSetting
  const recordingStyle = styleRef.current
  // Keyboard toggle (hold style): the recording already exists, so there is no start to wait for.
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
  React.useEffect(() => announceDownload(downloadPercent), [downloadPercent, announceDownload])

  const speechOn = personal && repliesEnabled
  const speakingHere = speechOn && speaking?.sessionId === sessionId
  const errorHere = speechOn && speakError?.sessionId === sessionId ? speakError : null
  const speechAnnouncer = React.useRef(createSpeechAnnouncer())
  React.useEffect(() => {
    if (!speechOn) return
    const line = speechAnnouncer.current({
      speakingReplyId: speaking?.sessionId === sessionId ? speaking.replyId : null,
      stopRequests,
      cappedReplyId: replyCapped?.sessionId === sessionId ? replyCapped.replyId : null
    })
    if (line !== null) announceAgain(line)
  }, [speechOn, speaking, stopRequests, replyCapped, sessionId, announceAgain])

  const liveOn = personal && enabled
  const liveView = liveViewOf(live, liveError, sessionId, localOnce)
  // The start announcement names the engine once per run; a reconnect inside the run is not a new start.
  const engineAtStart = React.useRef(liveView.engineText)
  engineAtStart.current = liveView.engineText
  React.useEffect(() => {
    if (liveView.active && engineAtStart.current) announceAgain(engineAtStart.current)
  }, [liveView.active, announceAgain])
  // Keyed on the store's error object, so the same failure twice in a row is heard twice.
  const failureHere = liveError?.sessionId === sessionId ? liveError : null
  React.useEffect(() => {
    if (failureHere) announceAgain(geminiFailureText(failureHere))
  }, [failureHere, announceAgain])
  // Once when a run ends (true to false), so a reader who cannot see the End button hears the conversation stop. A failure
  // already spoke for itself, and an idle or limit close reads its own notice instead of the generic line.
  const endedHere = live?.sessionId === sessionId && live.state === 'ended' ? live : null
  const endLine = React.useRef<string | null>(null)
  endLine.current = liveEndAnnouncement(failureHere !== null, endedHere, liveNotices, ANNOUNCE_LIVE_ENDED, liveStartedAt)
  const wasActive = React.useRef(liveView.active)
  React.useEffect(() => {
    if (wasActive.current && !liveView.active && endLine.current !== null) announceAgain(endLine.current)
    wasActive.current = liveView.active
  }, [liveView.active, announceAgain])

  const settings = useSettingsStore((s) => s.settings)
  const keySet = useVoiceGeminiStore((s) => s.keySet)
  const localModelReady = useVoiceStore((s) => s.status?.model === 'ready')
  // The mic's availability depends on the key, so a Gemini-chosen composer reads it once at mount.
  React.useEffect(() => {
    if (keySet === null) void useVoiceGeminiStore.getState().refreshKeyStatus()
  }, [keySet])
  const showMic = enabled && available && dictationMicAvailable(settings, keySet)
  if (!available || (!enabled && !speechOn)) return null
  const startLive = () => {
    setLocalOnce(false)
    void useVoiceStore.getState().startLive(sessionId)
  }
  const errorCode = focused && lastError ? lastError.code : null
  const onErrorAction = () => {
    const store = useVoiceStore.getState()
    const { action } = voiceMessageFor(lastError?.code ?? 'internal', localModelReady)
    if (action === 'useLocal') void chooseLocalForDictation(document.activeElement, sessionId)
    else if (action === 'dismiss') store.clearError()
    else if (action === 'download' || DOWNLOAD_RETRY_CODES[lastError?.code ?? '']) void store.download()
    else onStart()
  }
  const onSpeechErrorAction = () => {
    const store = useVoiceStore.getState()
    const { action } = speakMessageFor(errorHere?.code ?? 'internal')
    if (action === 'useLocal') chooseLocalForReplies(document.activeElement)
    else if (action === 'download') void store.download('tts').then(() => store.clearSpeakError())
    else if (action === 'choose-clip') void store.pickReplyClip().then(() => store.clearSpeakError())
    else store.clearSpeakError()
  }
  const liveControls: LiveControlsProps | undefined = liveOn
    ? {
        ...liveView,
        onStart: startLive,
        onEnd: () => void useVoiceStore.getState().stopLive(),
        onRetry: startLive,
        onUseLocal: async () => {
          // Set before the start so the first state event already names it "Local (this session)".
          setLocalOnce(true)
          const started = await useVoiceStore.getState().startLive(sessionId, true)
          if (!started) setLocalOnce(false)
          return started
        },
        onOpenSettings: () => useViewStore.getState().openSettings('voice')
      }
    : undefined
  return (
    <>
      <ComposerVoiceView
        enabled={showMic}
        chord={chordDisplay(key)}
        recordingStyle={recordingStyle}
        phase={phase}
        elapsedMs={Math.max(0, now - startedAt)}
        motionReduced={isMotionReduced()}
        errorCode={errorCode}
        errorMessage={focused && lastError ? lastError.message : null}
        errorDetail={detailLineOf(focused ? lastError : null)}
        downloadPercent={downloadPercent}
        onStart={recordingStyle === 'click' ? clickToggle : onToggle}
        onStop={recordingStyle === 'click' ? clickToggle : phase === 'listening' ? onToggle : onStop}
        onCancel={onCancel}
        onErrorAction={onErrorAction}
        onUseGemini={keySet === true ? () => void chooseGeminiForDictation(document.activeElement, sessionId) : undefined}
        localModelReady={localModelReady}
        speech={
          speechOn
            ? {
                speaking: speakingHere,
                motionReduced: isMotionReduced(),
                errorCode: errorHere?.code ?? null,
                errorDetail: detailLineOf(errorHere?.error),
                canUseLocal: errorHere?.retry !== undefined,
                onStop: () => void useVoiceStore.getState().stopSpeaking(),
                onErrorAction: onSpeechErrorAction
              }
            : undefined
        }
        live={liveControls}
      />
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </>
  )
}
