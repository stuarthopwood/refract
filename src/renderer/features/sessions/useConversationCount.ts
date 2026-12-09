import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribeConversationsChanged } from '../chat/conversationChanges'
import { createStaleGuard, readConversations } from './useSessionConversations'

/**
 * A Session's Conversation count, read lazily: nothing is fetched until `arm` runs (first hover or focus of the
 * row, or the popover opening), because every Session row has the button and most are never touched.
 */
export function useConversationCount(sessionId: string): { count: number | null; arm(): void } {
  const [armed, setArmed] = useState(false)
  const [count, setCount] = useState<number | null>(null)
  const guard = useRef(createStaleGuard()).current

  const arm = useCallback(() => setArmed(true), [])

  useEffect(() => {
    if (!armed) return
    const read = async () => {
      const ticket = guard.next()
      const result = await readConversations(sessionId)
      // A failed read keeps the last known count: the popover itself shows the error.
      if (guard.isCurrent(ticket) && result.ok) setCount(result.value.length)
    }
    void read()
    return subscribeConversationsChanged((changed) => {
      if (changed === sessionId) void read()
    })
  }, [armed, guard, sessionId])

  // A response that lands after unmount must not set state.
  useEffect(() => () => void guard.next(), [guard])

  return { count, arm }
}
