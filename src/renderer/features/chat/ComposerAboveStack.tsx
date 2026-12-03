// The stack mounted directly above the composer in `ChatPane.tsx`; the banner slot (#2169) comes last so it sits directly above it.
// One mount point so `ChatPane.tsx` (a baseline-capped file) does not grow.
import { AdvisorRosterNotice } from './AdvisorRosterNotice'
import { ComposerBannerSlot } from './ComposerBannerSlot'
import { collectBanners } from './composerBanners'
import { CurrentWorkBanner } from './CurrentWorkBanner'
import { useLongConversationBanners } from './LongConversation'
import { PinnedTodoPanel } from './PinnedTodoPanel'
import { QueuedPanel } from './QueuedPanel'
import { useAgentStoppedBanner } from './useAgentStoppedBanner'
import { useCostCapBanner } from './useCostCapBanner'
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
  const costCap = useCostCapBanner(sessionId)
  const entries = collectBanners({ retry, costCap, stopped, pause, longConversation })
  return (
    <>
      <PinnedTodoPanel sessionId={sessionId} />
      <QueuedPanel queued={queued} />
      <AdvisorRosterNotice sessionId={sessionId} />
      <CurrentWorkBanner sessionId={sessionId} />
      <ComposerBannerSlot sessionId={sessionId} entries={entries} />
    </>
  )
}
