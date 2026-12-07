// #1284 (spec 040 FR-001): the Retry banner shown while OMP retries a failing model call
// ("Retrying, attempt N of M") with a Stop button that aborts the turn. OMP emits
// `auto_retry_start`/`auto_retry_end` for retryable errors, which Rust folds into `readout.retry`
// (`readout_activity.rs`); the Session row reads the same field. The current-work banner leaves
// the retry text to this banner so only one retry line shows. It is a non-live region: the start
// and the end of the retry are announced once through the chat-area announcer.
import { useEffect, useMemo, useRef } from 'react'
import { EMPTY_READOUT_ENTRY, useReadoutStore } from '@/state'
import { focusSessionPane, isFocusStranded } from '@/lib/focus'
import { useChatAreaAnnouncer } from './chatAreaAnnouncer'
import type { ComposerBanner } from './composerBanners'
import { stopAndRestore } from './restoreQueue'

interface RetryState {
  attempt: number
  maxAttempts: number
}

/** Wraps an async action so a second call while one runs is ignored. */
export function guardReentry(run: () => Promise<unknown>): () => Promise<void> {
  let running = false
  return async () => {
    if (running) return
    running = true
    try {
      await run()
    } finally {
      running = false
    }
  }
}

/** `focusInside` records that focus is on the banner, so "Retry finished" can hand it to the composer instead of <body>. */
export function retryBannerEntry(retry: RetryState | null | undefined, focusInside: { current: boolean }, onStop: () => void): ComposerBanner | null {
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
    // Hidden behind "+N more" while still retrying: the slot already moved focus, so "Retry finished" must not steal it.
    onDemote: () => {
      focusInside.current = false
    },
    actions: [{ label: 'Stop', ariaLabel: 'Stop retrying', variant: 'ghost', onClick: onStop }]
  }
}

/** "Retry finished" hands focus to the composer only when the banner held it and it is now stranded; focus the user moved elsewhere stays put. */
export function releaseRetryFocus(focusInside: { current: boolean }, sessionId: string): void {
  if (!focusInside.current) return
  focusInside.current = false
  if (isFocusStranded(document.activeElement, null)) focusSessionPane(sessionId)
}

export function useRetryBanner(sessionId: string): ComposerBanner | null {
  const retry = useReadoutStore((s) => (s.bySession[sessionId] ?? EMPTY_READOUT_ENTRY).readout.retry)
  const announce = useChatAreaAnnouncer((s) => s.announce)
  const wasRetrying = useRef(false)
  const focusInside = useRef(false)
  const stop = useMemo(() => guardReentry(() => stopAndRestore(sessionId, () => focusSessionPane(sessionId))), [sessionId])

  useEffect(() => {
    if (retry && !wasRetrying.current) announce(`Retrying, attempt ${retry.attempt} of ${retry.maxAttempts}`)
    if (wasRetrying.current && !retry) {
      announce('Retry finished')
      releaseRetryFocus(focusInside, sessionId)
    }
    wasRetrying.current = !!retry
  }, [retry, announce, sessionId])

  return retryBannerEntry(retry, focusInside, () => void stop())
}
