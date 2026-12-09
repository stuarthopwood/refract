import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConversationInfo } from '../../../shared/model'
import { subscribeConversationsChanged } from '../chat/conversationChanges'
import { createStaleGuard, readConversations } from './useSessionConversations'

interface ConversationCountDeps {
  sessionId: string
  read(sessionId: string): Promise<{ ok: true; value: ConversationInfo[] } | { ok: false; message: string }>
  subscribe(listener: (changedSessionId: string) => void): () => void
  onCount(count: number): void
}

export interface ConversationCountController {
  /** Starts reading: the first call reads once and watches for changes; later calls do nothing. */
  arm(): void
  /** While the open list supplies the count, events and responses are ignored; a change seen meanwhile is read once on release (cheaper than always reading: an untouched open and close costs nothing). */
  hold(held: boolean): void
  /** The open list showed this Session's count, which is newer than any change seen so far, so closing needs no read; a close with nothing reported (still loading, or failed) reads. */
  report(): void
  /** The popover opens: holds, then arms, so opening costs no read of its own. */
  open(): void
  dispose(): void
}

/** The read-on-demand count for one Session, free of React so its ordering rules can be tested. */
export function createConversationCount(deps: ConversationCountDeps): ConversationCountController {
  const guard = createStaleGuard()
  let unsubscribe: (() => void) | null = null
  let held = false
  let disposed = false
  let dirty = false
  let reported = false

  const read = async () => {
    dirty = false
    const ticket = guard.next()
    const result = await deps.read(deps.sessionId)
    // A failed read keeps the last known count: the popover itself shows the error.
    if (!disposed && !held && guard.isCurrent(ticket) && result.ok) deps.onCount(result.value.length)
  }

  const arm = () => {
    if (unsubscribe || disposed) return
    unsubscribe = deps.subscribe((changed) => {
      if (changed !== deps.sessionId) return
      if (held) dirty = true
      else void read()
    })
    if (!held) void read()
  }
  const hold = (next: boolean) => {
    const wasHeld = held
    held = next
    if (next) {
      guard.next()
      if (!wasHeld) reported = false
    } else if (wasHeld && (dirty || !reported) && !disposed) void read()
  }

  return {
    arm,
    hold,
    // Held first: the list that opens reads for itself, so arming must not issue a second read.
    open() {
      hold(true)
      arm()
    },
    report() {
      reported = true
      dirty = false
    },
    dispose() {
      disposed = true
      guard.next()
      unsubscribe?.()
      unsubscribe = null
    }
  }
}

/** A count read for another Session is never shown on this one (the row's Session can change under the same component). */
export function visibleCount(state: { sessionId: string; count: number | null }, sessionId: string): number | null {
  return state.sessionId === sessionId ? state.count : null
}

/**
 * A Session's Conversation count, read lazily: nothing is fetched until `arm` runs (first hover or focus of the
 * row or button), because every Session row has the button and most are never touched. While `open` the list's
 * own read feeds `report` instead.
 */
export function useConversationCount(
  sessionId: string,
  open: boolean
): { count: number | null; arm(): void; beginOpen(): void; report(count: number): void } {
  const [state, setState] = useState<{ sessionId: string; count: number | null }>({ sessionId, count: null })
  const controller = useRef<ConversationCountController | null>(null)
  const openRef = useRef(open)
  openRef.current = open

  useEffect(() => {
    const created = createConversationCount({
      sessionId,
      read: readConversations,
      subscribe: subscribeConversationsChanged,
      onCount: (count) => setState({ sessionId, count })
    })
    created.hold(openRef.current)
    controller.current = created
    return () => {
      created.dispose()
      controller.current = null
    }
  }, [sessionId])

  useEffect(() => {
    controller.current?.hold(open)
  }, [open])

  const arm = useCallback(() => controller.current?.arm(), [])
  const beginOpen = useCallback(() => controller.current?.open(), [])
  const report = useCallback(
    (count: number) => {
      controller.current?.report()
      setState({ sessionId, count })
    },
    [sessionId]
  )

  return { count: visibleCount(state, sessionId), arm, beginOpen, report }
}
