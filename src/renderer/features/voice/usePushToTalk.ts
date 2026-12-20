import { useEffect } from 'react'
import { resolveRecordingStyle, useSettingsStore } from '@/state/settings-store'
import { frontSessionIdOf, useSplitStore } from '@/state/split-store'
import { useViewStore } from '@/state/view-store'
import { selectDictationError, useVoiceStore } from '@/state/voice-store'
import type { IpcError } from '../../../shared/ipc'
import type { VoiceModelKind, VoiceStatus } from '../../../shared/ipc-voice'
import type { VoiceRecordingStyle } from '../../../shared/model'
import { chordFromSetting, codeChordMatches, keyupEndsChord } from './voiceChord'
import { PTT_IDLE, pttReduce, type BackendPhase, type PttCommand, type PttEvent, type PttState } from './pushToTalkMachine'

// A failed start or a lost device sets `lastError`, which outranks the (already cleared) recording phase; a reply-voice failure is not one.
function backendPhase(state: { lastError: IpcError | null; lastErrorModel: VoiceModelKind | null; status: VoiceStatus | null }): BackendPhase {
  if (selectDictationError(state)) return 'error'
  return state.status?.recording?.phase ?? 'idle'
}

// Speech and recording never overlap (FR-022): the reply is stopped, and that stop awaited, before the mic opens.
async function startAfterSpeech(sessionId: string): Promise<boolean> {
  const voice = useVoiceStore.getState()
  if (voice.speaking) await voice.stopSpeaking()
  return useVoiceStore.getState().startRecording(sessionId)
}

let adoptMicStartImpl: ((started: Promise<boolean>) => void) | null = null

/** Tells the shell listeners the mic button started a recording, so they can cancel it on Esc or blur. A no-op until the shell is mounted. */
export function adoptMicStart(started: Promise<boolean>): void {
  adoptMicStartImpl?.(started)
}

/** The chord listeners; returns the disposer. Settings are read per event so a rebinding needs no remount. */
export function startPushToTalk(): () => void {
  let state: PttState = PTT_IDLE
  // The start request in flight: a release or cancel before it resolves must wait for the backend to accept it.
  let pending: Promise<boolean> = Promise.resolve(false)
  let escapeAttached = false
  // Only a recording the chord started ends on its release: a mic-button recording shares the Space key.
  let chordHeld = false
  // Read when a recording begins, so changing the style mid-recording applies from the next one.
  let activeStyle: VoiceRecordingStyle = 'click'

  // Capture phase plus stopPropagation keeps Escape from reaching MessageInput, whose Esc clears the draft (FR-005).
  const onEscape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    dispatch({ type: 'escape' })
  }

  function syncEscape(): void {
    const wanted = state.kind === 'listening'
    if (wanted === escapeAttached) return
    escapeAttached = wanted
    if (wanted) window.addEventListener('keydown', onEscape, true)
    else window.removeEventListener('keydown', onEscape, true)
  }

  function dispatch(event: PttEvent, sessionId?: string): PttCommand {
    const before = state
    const step = pttReduce(state, event)
    state = step.state
    if (state.kind === 'listening' && before.kind !== 'listening') activeStyle = resolveRecordingStyle(useSettingsStore.getState().settings)
    if (state.kind !== 'listening') chordHeld = false
    syncEscape()
    const voice = useVoiceStore.getState()
    // A recording the backend already reports (the mic button started it) has no start in flight to wait for.
    const accepted = before.kind === 'listening' && before.confirmed
    const whenAccepted = (run: () => Promise<void>): void => {
      if (accepted) void run()
      else void pending.then((started) => { if (started) void run() })
    }
    if (step.command === 'start' && sessionId) pending = startAfterSpeech(sessionId)
    else if (step.command === 'stop') whenAccepted(() => useVoiceStore.getState().stopRecording())
    else if (step.command === 'cancel') whenAccepted(() => useVoiceStore.getState().cancelRecording())
    return step.command
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return
    const { settings } = useSettingsStore.getState()
    if (!settings.voiceInputEnabled) return
    if (!codeChordMatches(event, chordFromSetting(settings.voicePushToTalkKey ?? ''))) return
    const sessionId = useViewStore.getState().view === 'chat' ? frontSessionIdOf(useSplitStore.getState()) : null
    if (!sessionId) return
    event.preventDefault()
    // Auto-repeat of a held chord must not restart a recording that just ended.
    if (event.repeat) return
    const style = state.kind === 'listening' ? activeStyle : resolveRecordingStyle(settings)
    if (style === 'click') dispatch({ type: 'chordPress' }, sessionId)
    else if (dispatch({ type: 'chordDown' }, sessionId) === 'start') chordHeld = true
  }

  const onKeyUp = (event: KeyboardEvent): void => {
    if (state.kind !== 'listening' || !chordHeld) return
    if (keyupEndsChord(event, chordFromSetting(useSettingsStore.getState().settings.voicePushToTalkKey ?? ''))) dispatch({ type: 'chordUp' })
  }

  const onBlur = (): void => void dispatch({ type: 'blur' })
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') dispatch({ type: 'blur' })
  }

  let lastPhase = backendPhase(useVoiceStore.getState())
  const stopStore = useVoiceStore.subscribe((next) => {
    const phase = backendPhase(next)
    if (phase === lastPhase) return
    lastPhase = phase
    dispatch({ type: 'statusChanged', phase })
  })

  // A mic-button start enters the machine too, so Esc or a blur during its pending start cancels it once accepted.
  adoptMicStartImpl = (started) => {
    if (state.kind !== 'idle' && state.kind !== 'error') return
    dispatch({ type: 'micStart' })
    pending = started
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
    document.removeEventListener('visibilitychange', onVisibility)
    if (escapeAttached) window.removeEventListener('keydown', onEscape, true)
    adoptMicStartImpl = null
    stopStore()
  }
}

/** Mounted once in the app shell. */
export function usePushToTalk(): void {
  useEffect(() => startPushToTalk(), [])
}
