// Pause mode (#477, #2169 FR-287): the "Pausing after this turn" banner. It used to sit at the top of the chat body
// (`PausedBody.tsx`), far from the composer; it is now an entry in the one slot above the composer.
import { focusSessionPane } from '@/lib/focus'
import { useSessionsStore } from '@/state'
import type { ComposerBanner } from './composerBanners'
import { setSessionPaused } from './pauseActions'

/** The banner for a Pausing Session (turn still running); a Paused Session has the overlay instead, so no entry. */
export function pauseBannerEntry(pause: string | undefined, cancel: () => void): ComposerBanner | null {
  if (pause !== 'pausing') return null
  return {
    id: 'pause',
    severity: 'paused',
    title: 'Pausing after this turn',
    // Region, not alert: PausedBody's polite announcer already speaks the change once.
    role: 'region',
    label: 'Pausing',
    actions: [{ label: 'Cancel pause', onClick: cancel }]
  }
}

export function usePauseBanner(sessionId: string): ComposerBanner | null {
  const pause = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.pause)
  return pauseBannerEntry(pause, () => {
    // The button leaves with the banner; focus goes to the composer rather than <body>.
    void setSessionPaused(sessionId, false).then((ok) => {
      if (ok) focusSessionPane(sessionId)
    })
  })
}
