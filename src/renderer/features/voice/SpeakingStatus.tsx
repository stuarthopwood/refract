import * as React from 'react'
import { SquareIcon, Volume2Icon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { cn } from '@/lib/utils'
import { VoiceMessageAlert } from './ListeningStatus'
import { speakMessageFor } from './speakMessages'

export interface SpeakingStatusProps {
  speaking: boolean
  /** `isMotionReduced()`: the pulse is decoration, so it is dropped rather than slowed. */
  motionReduced: boolean
  /** The speech error of this Session's newest reply, else null. */
  errorCode: string | null
  onStop: () => void
  onErrorAction: () => void
}

/** The Speaking line with its Stop button and the one inline speech error; text plus icon, never colour alone. The live region is the composer's. */
export function SpeakingStatus({ speaking, motionReduced, errorCode, onStop, onErrorAction }: SpeakingStatusProps) {
  const errorHandoff = React.useRef<HTMLElement | null>(null)
  if (!speaking && !errorCode) return null
  const failure = errorCode ? speakMessageFor(errorCode) : null
  return (
    <>
      {speaking && (
        <span data-voice-status="speaking" className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Volume2Icon aria-hidden className={cn('size-3.5', !motionReduced && 'animate-pulse')} />
          Speaking
          <IconButton label="Stop speaking" onClick={onStop}>
            <SquareIcon />
          </IconButton>
        </span>
      )}
      {failure && errorCode && (
        <VoiceMessageAlert
          message={failure.message}
          action={failure.action === null ? null : failure.action === 'retry' ? 'retry' : 'button'}
          actionLabel={failure.actionLabel}
          destructive={errorCode !== 'recording-active'}
          onAction={onErrorAction}
          handoffTo={errorHandoff}
        />
      )}
    </>
  )
}
