import { GitForkIcon, MessageSquareIcon } from 'lucide-react'
import { SourceTag } from '@/components/SourceTag'
import { focusSessionPane, focusSessionsNav } from '@/lib/focus'
import { useSessionsStore, useSplitStore } from '@/state'
import type { MessageSource } from '../../../shared/model'

interface SessionSourceLineProps {
  source: Extract<MessageSource, { kind: 'session' | 'parent' }>
  /** Names the line so the bubble can take its accessible name from it. */
  id: string
  /** The Session showing this turn, used to check a parent chip. */
  sessionId?: string | null
}

/** False for a forged parent envelope, whose chip is not rendered (so nothing may reference its id). */
export function useParentChipShown(parentId: string, sessionId?: string | null): boolean {
  return useSessionsStore((state) => state.sessions.find((s) => s.id === sessionId)?.parentSessionId === parentId)
}

/**
 * "From Session <name>" above a user turn another Session sent (#1858, ADR 0008), or "From parent
 * Session <name>" above a child Session's first turn (#2062, spec 001 FR-395). A parent turn carries
 * only the id, so its name is read from the Session list: it shows the parent's current name, and
 * "(deleted)" once the parent is gone.
 */
export function SessionSourceLine({ source, id, sessionId }: SessionSourceLineProps) {
  // Looked up here so ordinary user turns never subscribe to the sessions list.
  const listed = useSessionsStore((state) => state.sessions.find((s) => s.id === source.sessionId))
  const shown = useParentChipShown(source.sessionId, sessionId)
  const senderExists = listed !== undefined
  const name = source.kind === 'session' ? source.name : (listed?.name || 'parent Session')
  // Forged parent envelope: plain turn.
  if (source.kind === 'parent' && !shown) return null
  const label = source.kind === 'parent' ? 'From parent Session' : 'From Session'
  // `replaceFocused` swaps the visible pane; `open(id, true)` is the user-initiated switch.
  // Focus moves to the new pane once rendered, else to the Sessions nav.
  const action = senderExists
    ? {
        label: name,
        // No aria-label: the visible name is the link's name, and the bubble group's name reads this line.
        onActivate: () => {
          useSplitStore.getState().replaceFocused(source.sessionId)
          void useSessionsStore.getState().open(source.sessionId, true)
          requestAnimationFrame(() => {
            if (!focusSessionPane(source.sessionId)) focusSessionsNav()
          })
        }
      }
    : undefined
  return (
    <div id={id} className="mb-1 flex justify-end text-xs">
      <SourceTag
        icon={source.kind === 'parent' ? GitForkIcon : MessageSquareIcon}
        label={senderExists ? label : source.kind === 'parent' ? `${label} (deleted)` : `${label} ${name} (deleted)`}
        action={action}
      />
    </div>
  )
}
