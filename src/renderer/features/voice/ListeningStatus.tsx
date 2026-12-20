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

interface VoiceMessageAlertProps {
  message: string
  /** The model, status and Google's reason as one plain line under the message; absent when nothing is known. */
  detail?: string | null
  /** `retry` is the shared Retry button, `button` a ghost button with `actionLabel` (and `actionAriaLabel` when given), `useLocal` the same button carrying `actionAriaLabel`, `null` shows the message alone. */
  action: 'retry' | 'button' | 'useLocal' | null
  actionLabel: string
  /** The accessible name of the `useLocal` or `button` action; it must contain `actionLabel`. */
  actionAriaLabel?: string
  onAction: () => void
  handoffTo: React.RefObject<HTMLElement | null>
  /** A failure is destructive; a wait (speech paused while recording) is not. */
  destructive?: boolean
  /** A `status` alert is announced through the composer's polite region instead, so it does not read twice. */
  status?: boolean
  /** A second ghost button right after the main action; both wrap onto their own line in a narrow pane. */
  secondary?: { label: string; ariaLabel: string; onAction: () => void }
  /** Further ghost buttons after the main action. */
  children?: React.ReactNode
}

/** The inline message in the composer controls, shared by dictation, spoken-reply and Live errors; `basis-full` gives it its own line in the wrapping cluster. */
export function VoiceMessageAlert({ message, detail, action, actionLabel, actionAriaLabel, onAction, handoffTo, destructive = true, status = false, secondary, children }: VoiceMessageAlertProps) {
  return (
    <Alert variant={destructive ? 'destructive' : 'default'} box="inline" className="basis-full" {...(status ? { role: 'status', 'aria-live': 'off' as const } : {})}>
      <OctagonXIcon aria-hidden />
      <AlertDescription className="[overflow-wrap:anywhere]">{message}</AlertDescription>
      {detail && <AlertDescription className="text-xs [overflow-wrap:anywhere]">{detail}</AlertDescription>}
      {(action || secondary || children) && (
        <AlertActions>
          {action === 'retry' ? (
            <RetryButton busy={false} onRetry={onAction} handoffTo={handoffTo} />
          ) : action === 'button' || action === 'useLocal' ? (
            <Button size="sm" variant="ghost" aria-label={actionAriaLabel} onClick={onAction}>
              {actionLabel}
            </Button>
          ) : null}
          {secondary && (
            <Button size="sm" variant="ghost" aria-label={secondary.ariaLabel} onClick={secondary.onAction}>
              {secondary.label}
            </Button>
          )}
          {children}
        </AlertActions>
      )}
    </Alert>
  )
}

interface VoiceErrorAlertProps {
  code: string
  /** The backend's message; for a Gemini code with no detail fields it already names the model, status and Google's reason, so it replaces the table sentence. */
  message?: string | null
  /** The model, status and Google's reason as one line under the table sentence; when set, the backend message is not shown, so nothing reads twice. */
  detail?: string | null
  /** Re-runs the failed step; the label comes from the message table. */
  onAction: () => void
  /** Set only when a saved key lets the local-model failure offer Use Gemini. */
  onUseGemini?: () => void
  /** False when no local model is downloaded: "Use local this time" cannot work, so a Gemini error offers Download model. */
  localModelReady?: boolean
  handoffTo: React.RefObject<HTMLElement | null>
}

/** The inline dictation error, with the action its code offers and, for a missing local model, Use Gemini. */
export function VoiceErrorAlert({ code, message: backendMessage, detail, onAction, onUseGemini, localModelReady = true, handoffTo }: VoiceErrorAlertProps) {
  const { message, action, actionLabel, secondary } = voiceMessageFor(code, localModelReady)
  return (
    <VoiceMessageAlert
      message={code.startsWith('gemini_') && backendMessage && !detail ? backendMessage : message}
      detail={detail ?? null}
      action={action === 'retry' || action === 'useLocal' ? action : 'button'}
      actionLabel={actionLabel}
      actionAriaLabel={action === 'useLocal' || action === 'download' ? `${actionLabel} for Dictation` : undefined}
      onAction={onAction}
      handoffTo={handoffTo}
      secondary={secondary && onUseGemini ? { label: secondary.actionLabel, ariaLabel: `${secondary.actionLabel} for Dictation`, onAction: onUseGemini } : undefined}
    />
  )
}
