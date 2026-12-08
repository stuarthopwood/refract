import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { ConversationInfo, ConversationTree } from '../../../shared/model'
import { treeActionMessage } from './conversationTree'

export interface SelectedConversationTree {
  tree: ConversationTree | null
  loading: boolean
  error: string | null
  /** For updates that follow a successful write, such as a saved label. */
  setTree: Dispatch<SetStateAction<ConversationTree | null>>
  reload(): Promise<void>
}

/**
 * Loads the message tree of the selected Conversation. The current one is read live (a running turn's newest messages
 * and OMP's own labels); any other is read from its file. A read that finishes after the selection moved on is dropped.
 */
export function useSelectedConversationTree(sessionId: string, selected: ConversationInfo | null): SelectedConversationTree {
  const [tree, setTree] = useState<ConversationTree | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const generation = useRef(0)
  const file = selected?.file ?? null
  const isCurrent = selected?.isCurrent ?? false

  const reload = useCallback(async () => {
    const mine = ++generation.current
    setTree(null)
    setError(null)
    if (file === null) {
      setLoading(false)
      return
    }
    setLoading(true)
    const result = await (isCurrent ? window.refract.conversations.tree(sessionId) : window.refract.conversations.treeOf(sessionId, file))
    if (mine !== generation.current) return
    setLoading(false)
    if (result.ok) setTree(result.value)
    else setError(treeActionMessage(result.error))
  }, [sessionId, file, isCurrent])

  useEffect(() => {
    void reload()
    // Invalidates a read still in flight when the selection changes or the dialog unmounts.
    return () => {
      generation.current++
    }
  }, [reload])

  return { tree, loading, error, setTree, reload }
}
