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
    // The ghost hover fill is `bg-muted` (`--ghost-hover-bg` in dark themes), the paused frame's own colour, and `--accent` equals `--muted`,
    // so the fill is `bg-background` on both the light and the `dark:` hover.
    actions: [{ label: 'Cancel pause', variant: 'ghost', className: 'hover:bg-background dark:hover:bg-background', onClick: cancel }]
  }
}

/** The button leaves with the banner; focus goes to the composer rather than <body>, but only once the pause was actually cancelled. */
export async function cancelPause(sessionId: string): Promise<void> {
  if (await setSessionPaused(sessionId, false)) focusSessionPane(sessionId)
}

export function usePauseBanner(sessionId: string): ComposerBanner | null {
  const pause = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.pause)
  return pauseBannerEntry(pause, () => void cancelPause(sessionId))
}
