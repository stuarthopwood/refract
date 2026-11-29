// #1284 (spec 040 FR-001): the Retry banner shown while OMP retries a failing model call
// ("Retrying, attempt N of M") with a Stop button that aborts the turn. OMP emits
// `auto_retry_start`/`auto_retry_end` for retryable errors, which Rust folds into `readout.retry`
// (`readout_activity.rs`); the Session row reads the same field. The current-work banner leaves
// the retry text to this banner so only one retry line shows. It is a non-live region: the start
// and the end of the retry are announced once through the chat-area announcer.
import { useEffect, useRef } from 'react'
import { EMPTY_READOUT_ENTRY, useReadoutStore } from '@/state'
import { focusSessionPane } from '@/lib/focus'
import { useChatAreaAnnouncer } from './chatAreaAnnouncer'
import type { ComposerBanner } from './composerBanners'
import { stopAndRestore } from './restoreQueue'

export function useRetryBanner(sessionId: string): ComposerBanner | null {
  const retry = useReadoutStore((s) => (s.bySession[sessionId] ?? EMPTY_READOUT_ENTRY).readout.retry)
  const announce = useChatAreaAnnouncer((s) => s.announce)
  const wasRetrying = useRef(false)
  const focusInside = useRef(false)
  const stopping = useRef(false)

  useEffect(() => {
    if (retry && !wasRetrying.current) announce(`Retrying, attempt ${retry.attempt} of ${retry.maxAttempts}`)
    if (wasRetrying.current && !retry) {
      announce('Retry finished')
      if (focusInside.current) {
        focusInside.current = false
        focusSessionPane(sessionId)
      }
    }
    wasRetrying.current = !!retry
  }, [retry, announce, sessionId])

  async function handleStop() {
    if (stopping.current) return
    stopping.current = true
    try {
      await stopAndRestore(sessionId, () => focusSessionPane(sessionId))
    } finally {
      stopping.current = false
    }
  }

  if (!retry) return null
  return {
    id: 'retry',
    severity: 'warning',
    title: 'Retrying',
    detail: `Attempt ${retry.attempt} of ${retry.maxAttempts}`,
    role: 'region',
    label: 'Retrying',
    slot: 'retry-banner',
    testId: 'retry-line',
    onFocus: () => {
      focusInside.current = true
    },
    onBlur: (event) => {
      // A button removed with focus fires blur on a disconnected target: keep the flag then.
      if (event.target instanceof Node && event.target.isConnected) focusInside.current = false
    },
    actions: [{ label: 'Stop', ariaLabel: 'Stop retrying', variant: 'text', onClick: () => void handleStop() }]
  }
}
