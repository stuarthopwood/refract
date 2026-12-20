import * as React from 'react'
import { MicIcon, SquareIcon, Volume2Icon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { cn } from '@/lib/utils'
import { VoiceMessageAlert } from './ListeningStatus'
import type { VoiceProvider } from '../../../shared/model'
import { speakMessageFor } from './speakMessages'

export interface SpeakingStatusProps {
  speaking: boolean
  /** `isMotionReduced()`: the pulse is decoration, so it is dropped rather than slowed. */
  motionReduced: boolean
  /** The speech error of this Session's newest reply, else null. */
  errorCode: string | null
  /** The model, status and Google's reason of that error as one line; null when none is known. */
  errorDetail?: string | null
  /** The failed reply can be spoken locally once; without a retry, "Use local this time" would do nothing, so it is not offered. */
  canUseLocal?: boolean
  onStop: () => void
  onErrorAction: () => void
}

/** The engine in force: Gemini or Local, with a one-off local start named as such. Also the End tooltip and the start announcement. */
export function liveEngineText(provider: VoiceProvider, localOnce: boolean): string {
  const engine = provider === 'gemini' ? 'Gemini' : localOnce ? 'Local (this session)' : 'Local'
  return `Microphone on · ${engine}`
}

/** The Live line beside Start/End; unboxed metadata, text plus icon. The live region announcing it is the composer's. */
export function LiveEngineStatus({ text }: { text: string }) {
  return (
    <span data-voice-status="live" className="inline-flex min-w-0 max-w-full items-center gap-1 text-xs text-muted-foreground">
      <MicIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
    </span>
  )
}

/** The Session pane's composer input, found from any element inside that pane by the hook the composer sets on it (its label also names the side-question box). */
export function composerOf(inside: Element | null): HTMLElement | null {
  return inside?.closest('[data-session-pane]')?.querySelector<HTMLElement>('[data-composer-input]') ?? null
}

/** Stop disappears when speech ends, so a focused Stop hands focus to the composer instead of dropping it to the page. */
function StopSpeakingButton({ onStop }: { onStop: () => void }) {
  const ref = React.useRef<HTMLButtonElement>(null)
  React.useLayoutEffect(() => {
    return () => {
      if (ref.current && document.activeElement === ref.current) composerOf(ref.current)?.focus()
    }
  }, [])
  return (
    <IconButton ref={ref} label="Stop speaking" size="icon-xs" className="cursor-pointer border-composer-control-border" onClick={onStop}>
      <SquareIcon />
    </IconButton>
  )
}

/** The Speaking line with its Stop button and the one inline speech error; text plus icon, never colour alone. The live region is the composer's. */
export function SpeakingStatus({ speaking, motionReduced, errorCode, errorDetail = null, canUseLocal = false, onStop, onErrorAction }: SpeakingStatusProps) {
  const anchor = React.useRef<HTMLSpanElement>(null)
  const errorHandoff = React.useRef<HTMLElement | null>(null)
  // The error's Retry button goes away with the alert, so the composer is where focus lands.
  React.useLayoutEffect(() => {
    errorHandoff.current = composerOf(anchor.current)
  })
  if (!speaking && !errorCode) return null
  const spoken = errorCode ? speakMessageFor(errorCode) : null
  const failure = spoken && spoken.action === 'useLocal' && !canUseLocal ? { ...spoken, action: null } : spoken
  return (
    <span ref={anchor} className="contents">
      {speaking && (
        <span data-voice-status="speaking" className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Volume2Icon aria-hidden className={cn('size-3.5', !motionReduced && 'animate-pulse')} />
          Speaking
          <StopSpeakingButton onStop={onStop} />
        </span>
      )}
      {failure && errorCode && (
        <VoiceMessageAlert
          message={failure.message}
          detail={errorDetail}
          action={failure.action === null ? null : failure.action === 'retry' || failure.action === 'useLocal' ? failure.action : 'button'}
          actionLabel={failure.actionLabel}
          actionAriaLabel={`${failure.actionLabel} for Spoken replies`}
          destructive={errorCode !== 'recording-active'}
          onAction={onErrorAction}
          handoffTo={errorHandoff}
        />
      )}
    </span>
  )
}
