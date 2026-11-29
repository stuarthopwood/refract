import { useEffect } from 'react'
import { useSessionsStore } from '@/state/sessions-store'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import type { SessionStatus } from '../../../shared/model'

type StatusRow = { id: string; name: string; status: SessionStatus }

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
    if (status === 'needs-you' && !options.chatHidden) parts.push(`${name} needs you`)
    else if (status === 'idle' && before === 'working') parts.push(`${name} finished`)
    else if (status === 'stopped') parts.push(`${name} stopped`)
  }
  return parts.length > 0 ? parts.join('. ') : null
}

/** Mount once: announces status changes of Sessions outside the visible chat pane(s). */
export function useSessionStatusAnnouncer(visibleIds: readonly string[], chatHidden: boolean): void {
  const key = visibleIds.join(',')
  useEffect(() => {
    const visible = key === '' ? [] : key.split(',')
    let previous = new Map(useSessionsStore.getState().sessions.map((session) => [session.id, session.status]))
    return useSessionsStore.subscribe((state) => {
      const message = sessionStatusAnnouncement(previous, state.sessions, { visibleIds: visible, chatHidden })
      previous = new Map(state.sessions.map((session) => [session.id, session.status]))
      if (message) useChatAreaAnnouncer.getState().announce(message)
    })
  }, [key, chatHidden])
}
