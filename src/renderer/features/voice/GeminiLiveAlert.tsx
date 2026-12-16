import * as React from 'react'
import { Button } from '@/components/ui/button'
import type { LiveErrorCode } from '../../../shared/ipc-voice'
import { geminiErrorText } from '../settings/gemini-voice-text'
import { VoiceMessageAlert } from './ListeningStatus'

interface Offered {
  retry?: boolean
  local?: boolean
  settings?: boolean
}

// `internal` is a refused stop: the run is still active, so Retry (a start) would be refused too.
const OFFERED: Record<LiveErrorCode | 'internal', Offered> = {
  gemini_offline: { retry: true, local: true },
  gemini_rate_limited: { retry: true, local: true },
  gemini_error: { retry: true, local: true },
  gemini_missing_key: { local: true, settings: true },
  gemini_invalid_key: { local: true, settings: true },
  gemini_voice_rejected: { local: true, settings: true },
  keystore_unavailable: { settings: true },
  live_local_unavailable: { settings: true },
  live_agent_gone: {},
  internal: {}
}

// A code outside the table is a refused start (another recording is active): the backend message and a Retry.
const UNKNOWN: Offered = { retry: true }

export interface GeminiLiveFailure {
  code: string
  message: string
  /** Local Live can start; without it "Use local this time" is not offered. */
  canUseLocal: boolean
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
  return (
    <VoiceMessageAlert
      status
      message={geminiErrorText(failure)}
      action={offered.retry ? 'retry' : null}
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
