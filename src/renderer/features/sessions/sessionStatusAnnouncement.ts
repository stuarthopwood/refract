import { useEffect, useRef } from 'react'
import { useSessionsStore } from '@/state/sessions-store'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { sanitizeAnnouncementPart } from '@/lib/announcementText'
import type { SessionStatus } from '../../../shared/model'

type StatusRow = { id: string; name: string; status: SessionStatus }
type StatusMap = Map<string, SessionStatus>

/**
 * What a screen-reader user would otherwise miss: a Session they are not looking at asks for them,
 * finishes or stops. A hidden chat pane already announces "needs you" through its toggle, so that
 * case is left out when `chatHidden`.
 */
export function sessionStatusAnnouncement(
  previous: ReadonlyMap<string, SessionStatus>,
  sessions: readonly StatusRow[],
  options: { visibleIds: readonly string[]; chatHidden: boolean }
): string | null {
  const parts: string[] = []
  for (const { id, name, status } of sessions) {
    const before = previous.get(id)
    if (before === undefined || before === status || options.visibleIds.includes(id)) continue
    const label = sanitizeAnnouncementPart(name)
    if (status === 'needs-you' && !options.chatHidden) parts.push(`${label} needs you`)
    else if (status === 'idle' && before === 'working') parts.push(`${label} finished`)
    else if (status === 'stopped') parts.push(`${label} stopped`)
  }
  return parts.length > 0 ? parts.join('. ') : null
}

export function statusSnapshot(sessions: readonly StatusRow[]): StatusMap {
  return new Map(sessions.map((session) => [session.id, session.status]))
}

/**
 * Announces status transitions as the Sessions store changes. `previous` is owned by the caller and outlives
 * this subscription, so a transition that lands while a pane switch re-subscribes is compared against the last
 * statuses actually seen instead of being absorbed into a fresh baseline. The current state is checked once on
 * subscribe for the same reason. A Session removed from the store drops out of `previous`, so a later Session
 * reusing its id counts as new and stays silent.
 */
export function watchSessionStatuses(
  previous: { current: StatusMap },
  options: { visibleIds: readonly string[]; chatHidden: boolean },
  announce: (message: string) => void
): () => void {
  let lastSessions: readonly StatusRow[] | null = null
  const check = (sessions: readonly StatusRow[]) => {
    if (sessions === lastSessions) return
    lastSessions = sessions
    const message = sessionStatusAnnouncement(previous.current, sessions, options)
    previous.current = statusSnapshot(sessions)
    if (message) announce(message)
  }
  check(useSessionsStore.getState().sessions)
  return useSessionsStore.subscribe((state) => check(state.sessions))
}

/** Mount once: announces status changes of Sessions outside the visible chat pane(s). */
export function useSessionStatusAnnouncer(visibleIds: readonly string[], chatHidden: boolean): void {
  const key = visibleIds.join(',')
  const previous = useRef<{ current: StatusMap } | null>(null)
  useEffect(() => {
    previous.current ??= { current: statusSnapshot(useSessionsStore.getState().sessions) }
    const visible = key === '' ? [] : key.split(',')
    return watchSessionStatuses(previous.current, { visibleIds: visible, chatHidden }, (message) =>
      useChatAreaAnnouncer.getState().announce(message)
    )
  }, [key, chatHidden])
}
