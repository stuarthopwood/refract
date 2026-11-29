import * as React from 'react'
import { useClearedAnnouncement } from '../../lib/use-cleared-announcement'
import type { PendingRequest } from '../../../shared/model'

export interface ApprovalAnnouncementResult {
  /** Text for the approvals that appeared in this pass. Undefined when none did. */
  announcement: string | undefined
  /** What to remember for the next pass: only the approvals still pending, so a resolved one never blocks a later request that reuses its id. */
  seen: Set<string>
}

/**
 * An approval is announced the first time it is seen pending. The first pass for a Session (`prevSeen` null) only records, so opening a
 * Session that already waits on an approval stays silent; its card is right there and the Session list already says "needs you".
 * Pure, so the rule is tested without rendering.
 */
export function detectNewApprovals(prevSeen: ReadonlySet<string> | null, pending: readonly PendingRequest[]): ApprovalAnnouncementResult {
  const seen = new Set<string>()
  const fresh: string[] = []
  for (const request of pending) {
    if (request.kind !== 'approval') continue
    seen.add(request.requestId)
    if (prevSeen && !prevSeen.has(request.requestId)) fresh.push(request.tool)
  }
  return { announcement: fresh.length > 0 ? fresh.map((tool) => `Approval needed: ${tool}`).join('. ') : undefined, seen }
}

// Mounted outside the transcript's `role="log"` like the Stage announcer: a status inside it would be read twice. Covers the Session
// being viewed; a Session outside the visible chat pane is announced by `sessionStatusAnnouncement.ts`.
export function useApprovalAnnouncement(sessionId: string, pending: readonly PendingRequest[]): string {
  const [text, announce] = useClearedAnnouncement()
  const seenRef = React.useRef<{ sessionId: string; ids: ReadonlySet<string> } | null>(null)
  React.useEffect(() => {
    const previous = seenRef.current?.sessionId === sessionId ? seenRef.current.ids : null
    const { announcement, seen } = detectNewApprovals(previous, pending)
    seenRef.current = { sessionId, ids: seen }
    if (announcement) announce(announcement)
  }, [sessionId, pending, announce])
  return text
}
