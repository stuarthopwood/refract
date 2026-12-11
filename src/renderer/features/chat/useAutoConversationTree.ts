import { useEffect, useState } from 'react'
import type { ConversationTree } from '../../../shared/model'

interface AutoTreeInput {
  sessionId: string
  /** A message row was touched, so the tree is worth reading. */
  armed: boolean
  /** The agent is idle; the transcript changes on every token otherwise. */
  idle: boolean
  /** A prompt is on its way to the agent; the read waits so the two never overlap on its stdio (FR-936). */
  held: boolean
  /** Re-reads when the settled transcript changes. */
  settled: unknown
}

/** The live Conversation tree, read once per settled transcript while armed and idle, and not while a prompt is in flight. */
export function useAutoConversationTree({ sessionId, armed, idle, held, settled }: AutoTreeInput): ConversationTree | null {
  const [tree, setTree] = useState<ConversationTree | null>(null)
  useEffect(() => {
    if (!armed || !idle || held) return
    let stale = false
    void window.refract.conversations.tree(sessionId).then((result) => {
      if (!stale) setTree(result.ok ? result.value : null)
    })
    return () => {
      stale = true
    }
  }, [armed, idle, held, sessionId, settled])
  return tree
}
