import * as React from 'react'
import { AudioLinesIcon, SquareIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import type { VoiceLiveState } from '../../../shared/ipc-voice'
import type { LiveFailure } from '@/state/voice-store'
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
    failure: failure && { code: failure.code, message: failure.message, canUseLocal: failure.canUseLocal }
  }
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
  React.useLayoutEffect(() => {
    handoff.current = composerOf(anchor.current)
  })
  // The failure never takes focus; only a deliberate "Use local this time" moves it, once End exists.
  React.useEffect(() => {
    if (!focusEnd || !active) return
    focusEndOrComposer(control.current, composerOf(anchor.current))
    setFocusEnd(false)
  }, [focusEnd, active])
  const useLocal = async () => {
    // The focused button goes away with the failure, so focus is parked in the composer while the start is awaited.
    composerOf(anchor.current)?.focus()
    if (await onUseLocal()) setFocusEnd(true)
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
