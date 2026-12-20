import * as React from 'react'
import { AudioLinesIcon, SquareIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import type { VoiceLiveNotice, VoiceLiveState } from '../../../shared/ipc-voice'
import type { LiveFailure } from '@/state/voice-store'
import { liveEndedNotice } from '../chat/liveEndedNotice'
import { GeminiLiveAlert, type GeminiLiveFailure } from './GeminiLiveAlert'
import { composerOf, liveEngineText, LiveEngineStatus } from './SpeakingStatus'

interface Focusable {
  focus(): void
}

/** What the composer shows for one Session's Live conversation. */
export interface LiveView {
  /** A Live conversation runs in this Session. */
  active: boolean
  /** "Microphone on · Gemini" while active: the status line, the End tooltip and the start announcement share it. */
  engineText: string | null
  failure: GeminiLiveFailure | null
}

/** The Live view of one Session from the store's single Live state and error; another Session's run or failure shows nothing here. */
export function liveViewOf(live: VoiceLiveState | null, liveError: LiveFailure | null, sessionId: string, localOnce: boolean): LiveView {
  const here = live?.sessionId === sessionId && live.state !== 'ended' ? live : null
  const failure = liveError?.sessionId === sessionId ? liveError : null
  return {
    active: here !== null,
    engineText: here && liveEngineText(here.provider, localOnce),
    failure: failure && {
      code: failure.code,
      message: failure.message,
      canUseLocal: failure.canUseLocal,
      ...(failure.model !== undefined && { model: failure.model }),
      ...(failure.status !== undefined && { status: failure.status }),
      ...(failure.reason !== undefined && { reason: failure.reason }),
      ...(failure.retry === false && { retry: false as const })
    }
  }
}

/**
 * What the composer says once a run ends: the notice text for an idle or limit close, else the generic line.
 * A failure returns null, because its own announcement already ran and must not be overwritten by "ended".
 * Only a notice that arrived after the run began counts, so an earlier run's notice is never read as this one's.
 */
export function liveEndAnnouncement(
  failed: boolean,
  ended: VoiceLiveState | null,
  notices: readonly { notice: VoiceLiveNotice; at: number }[] | undefined,
  generic: string,
  runStartedAt: number | null
): string | null {
  if (failed) return null
  const reason = ended?.reason
  if (reason !== 'idle-timeout' && reason !== 'limit') return generic
  const entry = notices?.findLast((known) => known.notice.kind === reason && (runStartedAt === null || known.at > runStartedAt))
  return entry ? liveEndedNotice(entry.notice, 0).text : generic
}

/** One step of the post-"Use local this time" focus hand-off: End takes focus once, and the wish lapses if the run never started or has already ended. */
export function focusEndStep(pending: boolean, active: boolean, wasActive: boolean, failed: boolean): { focus: boolean; pending: boolean } {
  if (!pending) return { focus: false, pending: false }
  if (failed || (wasActive && !active)) return { focus: false, pending: false }
  if (active) return { focus: true, pending: false }
  return { focus: false, pending: true }
}

/** Whether the focus wish should be set once "Use local this time" resolves: not when the run already came and went while it was awaited. */
export function focusEndWish(started: boolean, active: boolean, ranSinceStart: boolean): boolean {
  if (!started) return false
  const step = focusEndStep(true, active, ranSinceStart, false)
  return step.focus || step.pending
}

/** End is where the user was working when "Use local this time" removed its own button; the composer input is the fallback. Reports whether anything took focus. */
export function focusEndOrComposer(end: Focusable | null, composer: Focusable | null): boolean {
  const target = end ?? composer
  target?.focus()
  return target !== null
}

export interface LiveControlsProps extends LiveView {
  onStart: () => void
  onEnd: () => void
  onRetry: () => void
  /** Resolves true once the backend accepted the local start. */
  onUseLocal: () => Promise<boolean>
  onOpenSettings: () => void
}

/** Personal Agent Start/End with the engine in force and the one inline failure. One button serves both, so it keeps its place across the toggle. */
export function LiveControls({ active, engineText, failure, onStart, onEnd, onRetry, onUseLocal, onOpenSettings }: LiveControlsProps) {
  const anchor = React.useRef<HTMLSpanElement>(null)
  const control = React.useRef<HTMLButtonElement>(null)
  const handoff = React.useRef<HTMLElement | null>(null)
  const [focusEnd, setFocusEnd] = React.useState(false)
  const wasActive = React.useRef(active)
  const activeNow = React.useRef(active)
  const ranSinceUseLocal = React.useRef(false)
  React.useLayoutEffect(() => {
    handoff.current = composerOf(anchor.current)
  })
  // The failure never takes focus; only a deliberate "Use local this time" moves it, once End exists. The flag is spent
  // on that focus, or dropped if the run ended or failed first, so a later Start never refocuses End.
  React.useEffect(() => {
    const step = focusEndStep(focusEnd, active, wasActive.current, failure !== null)
    wasActive.current = active
    activeNow.current = active
    if (active) ranSinceUseLocal.current = true
    if (step.focus) focusEndOrComposer(control.current, composerOf(anchor.current))
    if (step.pending !== focusEnd) setFocusEnd(step.pending)
  }, [focusEnd, active, failure])
  const useLocal = async () => {
    // The focused button goes away with the failure, so focus is parked in the composer while the start is awaited.
    composerOf(anchor.current)?.focus()
    ranSinceUseLocal.current = false
    const started = await onUseLocal()
    if (focusEndWish(started, activeNow.current, ranSinceUseLocal.current)) setFocusEnd(true)
  }
  return (
    <span ref={anchor} className="contents">
      <IconButton
        ref={control}
        data-live-control={active ? 'end' : 'start'}
        label={active ? 'End Live conversation' : 'Start Live conversation'}
        description={active ? (engineText ?? undefined) : undefined}
        size="icon-xs"
        className="cursor-pointer border-composer-control-border"
        onClick={active ? onEnd : onStart}
      >
        {active ? <SquareIcon /> : <AudioLinesIcon />}
      </IconButton>
      {active && engineText && <LiveEngineStatus text={engineText} />}
      {failure && <GeminiLiveAlert failure={failure} onRetry={onRetry} onUseLocal={() => void useLocal()} onOpenSettings={onOpenSettings} handoffTo={handoff} />}
    </span>
  )
}
