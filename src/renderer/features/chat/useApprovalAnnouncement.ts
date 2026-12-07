import * as React from 'react'
import { useClearedAnnouncement } from '../../lib/use-cleared-announcement'
import { sanitizeAnnouncementPart } from '../../lib/announcementText'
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
  const message = (tool: string) => {
    const name = sanitizeAnnouncementPart(tool)
    return name === '' ? 'Approval needed' : `Approval needed: ${name}`
  }
  return { announcement: fresh.length > 0 ? fresh.map(message).join('. ') : undefined, seen }
}

/** What `trackApprovals` remembers between passes: which Session it saw and the approvals still pending there. */
export interface ApprovalMemory {
  sessionId: string
  ids: ReadonlySet<string>
}

/**
 * One pass of the hook's effect, kept out of React so the Session-switch reset can be tested: a pass for a different Session than
 * the last one only records (no announcement), the same Session announces what is new. Returns the memory for the next pass.
 */
export function trackApprovals(
  memory: ApprovalMemory | null,
  sessionId: string,
  pending: readonly PendingRequest[],
  announce: (text: string) => void
): ApprovalMemory {
  const previous = memory?.sessionId === sessionId ? memory.ids : null
  const { announcement, seen } = detectNewApprovals(previous, pending)
  if (announcement) announce(announcement)
  return { sessionId, ids: seen }
}

// Mounted outside the transcript's `role="log"` like the Stage announcer: a status inside it would be read twice. Covers the Session
// being viewed; a Session outside the visible chat pane is announced by `sessionStatusAnnouncement.ts`.
export function useApprovalAnnouncement(sessionId: string, pending: readonly PendingRequest[]): string {
  const [text, announce] = useClearedAnnouncement()
  const memoryRef = React.useRef<ApprovalMemory | null>(null)
  React.useEffect(() => {
    memoryRef.current = trackApprovals(memoryRef.current, sessionId, pending, announce)
  }, [sessionId, pending, announce])
  return text
}
