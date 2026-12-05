import * as React from 'react'
import { MicIcon, OctagonXIcon } from 'lucide-react'
import { Alert, AlertActions, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { RetryButton } from '@/components/RetryButton'
import { cn } from '@/lib/utils'
import { voiceMessageFor } from './voiceMessages'

/** The hard recording cap (the backend stops at 120 s), so the clock never reads past it. */
const MAX_ELAPSED_SECONDS = 120

/** `0:07`, `1:05`, capped at `2:00`. */
export function formatElapsed(elapsedMs: number): string {
  const seconds = Math.min(MAX_ELAPSED_SECONDS, Math.max(0, Math.floor(elapsedMs / 1000)))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

interface ListeningStatusProps {
  phase: 'listening' | 'transcribing'
  elapsedMs: number
  /** `isMotionReduced()`: the pulse is decoration, so it is dropped rather than slowed. */
  motionReduced: boolean
}

/** The recording line; text plus icon, never colour alone. The live region announcing it is separate. */
export function ListeningStatus({ phase, elapsedMs, motionReduced }: ListeningStatusProps) {
  return (
    <span data-voice-status={phase} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      {phase === 'listening' ? (
        <>
          <MicIcon aria-hidden className={cn('size-3.5 text-destructive', !motionReduced && 'animate-pulse')} />
          Listening <span className="tabular-nums">{formatElapsed(elapsedMs)}</span>
        </>
      ) : (
        <>
          <Spinner className="size-3.5" />
          Transcribing
        </>
      )}
    </span>
  )
}

interface VoiceErrorAlertProps {
  code: string
  /** Re-runs the failed step; the label comes from the message table. */
  onAction: () => void
  retryBusy: boolean
  handoffTo: React.RefObject<HTMLElement | null>
}

/** The inline error under the composer controls, with the one action its code offers. */
export function VoiceErrorAlert({ code, onAction, retryBusy, handoffTo }: VoiceErrorAlertProps) {
  const { message, action, actionLabel } = voiceMessageFor(code)
  return (
    <Alert variant="destructive" box="inline" className="basis-full">
      <OctagonXIcon aria-hidden />
      <AlertDescription>{message}</AlertDescription>
      <AlertActions>
        {action === 'retry' ? (
          <RetryButton busy={retryBusy} onRetry={onAction} handoffTo={handoffTo} />
        ) : (
          <Button size="sm" variant="ghost" onClick={onAction}>
            {actionLabel}
          </Button>
        )}
      </AlertActions>
    </Alert>
  )
}
