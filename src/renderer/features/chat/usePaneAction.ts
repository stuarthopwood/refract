import { useCallback, useRef, useState } from 'react'
import { isOpening, useSessionsStore } from '@/state'
import {
  canBeginPaneAction,
  paneActionState,
  settlesPaneAction,
  type PaneActionKind,
  type PaneActionState,
  type RunningPaneAction
} from './paneAction'

export interface PaneActionControl {
  /** The viewed Session's state; one value replaces the separate recovering, resuming and starting-new flags. */
  state: PaneActionState
  /** Starts an action and returns its token, or null when another action or an open is in flight. */
  begin: (sessionId: string, kind: PaneActionKind) => number | null
  /** Clears the action only if `token` is still the running one. */
  end: (sessionId: string, token: number) => void
}

/** One action state per Session the pane shows, so a switch while an action runs neither blocks nor mislabels the next Session. */
export function usePaneAction(sessionId: string): PaneActionControl {
  const opening = useSessionsStore((s) => isOpening(s, sessionId))
  const [running, setRunning] = useState<Record<string, RunningPaneAction>>({})
  // Read synchronously so two clicks in one tick cannot both pass `begin`, which React state would allow.
  const runningRef = useRef(running)
  const nextToken = useRef(0)

  const begin = useCallback((id: string, kind: PaneActionKind) => {
    const current = paneActionState(runningRef.current[id], isOpening(useSessionsStore.getState(), id))
    if (!canBeginPaneAction(current)) return null
    nextToken.current += 1
    runningRef.current = { ...runningRef.current, [id]: { kind, token: nextToken.current } }
    setRunning(runningRef.current)
    return nextToken.current
  }, [])

  const end = useCallback((id: string, token: number) => {
    if (!settlesPaneAction(runningRef.current[id], token)) return
    const { [id]: _settled, ...rest } = runningRef.current
    runningRef.current = rest
    setRunning(rest)
  }, [])

  return { state: paneActionState(running[sessionId], opening), begin, end }
}
