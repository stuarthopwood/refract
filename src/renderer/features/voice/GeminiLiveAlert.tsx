import * as React from 'react'
import { Button } from '@/components/ui/button'
import type { LiveErrorCode } from '../../../shared/ipc-voice'
import { failureDetailLine, geminiErrorText, type FailureDetail } from '../settings/gemini-voice-text'
import { VoiceMessageAlert } from './ListeningStatus'

interface Offered {
  retry?: boolean
  local?: boolean
  settings?: boolean
}

const OFFERED: Record<LiveErrorCode, Offered> = {
  gemini_offline: { retry: true, local: true },
  gemini_rate_limited: { retry: true, local: true },
  gemini_error: { retry: true, local: true },
  gemini_missing_key: { local: true, settings: true },
  gemini_invalid_key: { local: true, settings: true },
  gemini_voice_rejected: { local: true, settings: true },
  keystore_unavailable: { settings: true },
  live_local_unavailable: { settings: true },
  live_agent_gone: {}
}

// A code outside the table is a refused start (another recording is active): the backend message and a Retry.
const UNKNOWN: Offered = { retry: true }

export interface GeminiLiveFailure extends FailureDetail {
  code: string
  message: string
  canUseLocal: boolean
  /** False for a refused End: the run is still active, so Retry (a start) would be refused too. */
  retry?: false
}

interface GeminiLiveAlertProps {
  failure: GeminiLiveFailure
  onRetry: () => void
  onUseLocal: () => void
  onOpenSettings: () => void
  /** Retry's landing spot once it goes away with the alert. */
  handoffTo: React.RefObject<HTMLElement | null>
}

/** The inline Live failure under Start/End; announced through the composer's region, so the alert itself stays quiet. */
export function GeminiLiveAlert({ failure, onRetry, onUseLocal, onOpenSettings, handoffTo }: GeminiLiveAlertProps) {
  const offered = Object.hasOwn(OFFERED, failure.code) ? OFFERED[failure.code as keyof typeof OFFERED] : UNKNOWN
  const showRetry = offered.retry && failure.retry !== false
  return (
    <VoiceMessageAlert
      status
      message={geminiErrorText(failure)}
      detail={failureDetailLine(failure)}
      action={showRetry ? 'retry' : null}
      actionLabel="Retry"
      onAction={onRetry}
      handoffTo={handoffTo}
    >
      {offered.local && failure.canUseLocal && (
        <Button size="sm" variant="ghost" onClick={onUseLocal}>
          Use local this time
        </Button>
      )}
      {offered.settings && (
        <Button size="sm" variant="ghost" onClick={onOpenSettings}>
          Open Voice settings
        </Button>
      )}
    </VoiceMessageAlert>
  )
}
