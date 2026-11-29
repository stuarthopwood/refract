// The stack mounted directly above the composer in `ChatPane.tsx`: the pinned todo panel, the Queued panel, the advisor roster
// and current-work banners, then the one banner slot (#2169: Hand off failed, Retry, Agent stopped, Pausing, Long conversation;
// the most severe shows, the rest sit behind "+N more"), last so it sits directly above the composer. Background agents live in
// the Subagents card and panel, not here. One mount point so `ChatPane.tsx` (a baseline-capped file) does not grow.
import { AdvisorRosterNotice } from './AdvisorRosterNotice'
import { ComposerBannerSlot } from './ComposerBannerSlot'
import { CurrentWorkBanner } from './CurrentWorkBanner'
import { useLongConversationBanners } from './LongConversation'
import { PinnedTodoPanel } from './PinnedTodoPanel'
import { QueuedPanel } from './QueuedPanel'
import { useAgentStoppedBanner } from './useAgentStoppedBanner'
import { usePauseBanner } from './usePauseBanner'
import type { QueuedMessages } from './useQueuedMessages'
import { useRetryBanner } from './useRetryBanner'

/** `stoppedBarAllowed` is false while a stop banner shows or a start is running. */
export function ComposerAboveStack({ sessionId, stoppedBarAllowed, queued }: { sessionId: string; stoppedBarAllowed: boolean; queued: QueuedMessages }) {
  // Every hook runs on every render (its effects and announcers must); the slot orders by severity, ties by this order.
  const longConversation = useLongConversationBanners(sessionId)
  const retry = useRetryBanner(sessionId)
  const stopped = useAgentStoppedBanner(sessionId, stoppedBarAllowed)
  const pause = usePauseBanner(sessionId)
  const entries = [retry, stopped, pause, ...longConversation].filter((entry) => entry !== null)
  return (
    <>
      <PinnedTodoPanel sessionId={sessionId} />
      <QueuedPanel queued={queued} />
      <AdvisorRosterNotice sessionId={sessionId} />
      <CurrentWorkBanner sessionId={sessionId} />
      <ComposerBannerSlot entries={entries} />
    </>
  )
}
