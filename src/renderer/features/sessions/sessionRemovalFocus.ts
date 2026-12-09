import { isFocusStranded, focusSessionRow, focusSessionsNav, neighbourSessionId, sessionOpenIds } from '@/lib/focus'

export type RemovalFocusTarget = { kind: 'session'; sessionId: string } | { kind: 'list' }

/** The next Session's open button, else the previous one's, else the Session list itself. */
export function removalFocusTarget(openIds: readonly string[], removedId: string): RemovalFocusTarget {
  const neighbour = neighbourSessionId(openIds, removedId)
  return neighbour === null ? { kind: 'list' } : { kind: 'session', sessionId: neighbour }
}

export interface RemovalFocusEnv {
  openIds(): readonly string[]
  focusStranded(): boolean
  focusSession(sessionId: string): boolean
  focusList(): void
  nextFrame(run: () => void): void
}

/**
 * Call while the removed Session's row is still mounted (a layout-effect cleanup): the neighbour is read then,
 * because once the row has left the DOM nothing says where it was. The one-frame request takes focus only if the
 * unmount left it stranded, and is spent either way. A row that is still connected when the frame runs (the cleanup
 * also fires on a plain id change) keeps focus first, then the neighbour, then the Sessions nav.
 */
export function handOffFocusAfterRemoval(removedId: string, env: RemovalFocusEnv): void {
  const target = removalFocusTarget(env.openIds(), removedId)
  env.nextFrame(() => {
    if (!env.focusStranded()) return
    if (env.focusSession(removedId)) return
    if (target.kind === 'session' && env.focusSession(target.sessionId)) return
    env.focusList()
  })
}

/** Whether focus sat anywhere inside the row (open button, menu trigger, resume button) when it unmounted: only then is focus about to be stranded. */
export function rowHeldFocus(active: Element | null, row: Element | null): boolean {
  return active !== null && row !== null && row.contains(active)
}

/** The sidebar tree hands focus on after a removal; a Manage sessions table row keeps its own surface fallback. */
export function handsOffFocusOnRemoval(layout: 'list' | 'table' | undefined): boolean {
  return layout !== 'table'
}

export const documentRemovalFocusEnv: RemovalFocusEnv = {
  openIds: sessionOpenIds,
  focusStranded: () => isFocusStranded(document.activeElement, null),
  focusSession: focusSessionRow,
  focusList: () => void focusSessionsNav(),
  nextFrame: (run) => void requestAnimationFrame(run)
}
