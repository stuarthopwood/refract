import { useEffect } from 'react'
import { useGitChangesStore } from '@/state'
import { useGitChangesWatch } from './useGitChangesWatch'

/**
 * Keeps the rail's Git changes badge live for the active Session while its panel was never opened (#1840).
 * It holds the shared refcounted watch and loads the first snapshot; the panel takes its own hold, so closing
 * the panel never stops this one and switching Session releases only this one.
 */
export function useActiveSessionGitWatch(sessionId: string | null): void {
  useGitChangesWatch(sessionId)

  useEffect(() => {
    if (sessionId) void useGitChangesStore.getState().load(sessionId)
  }, [sessionId])
}
