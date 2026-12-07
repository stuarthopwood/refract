/** The user actions a chat pane runs against a Session; at most one runs at a time. */
export type PaneActionKind = 'resuming' | 'recovering' | 'starting-new'

/** What one Session's pane is doing: `opening` is a passive or forced open in flight, the rest are `PaneActionKind`. */
export type PaneActionState = 'idle' | 'opening' | PaneActionKind

/** An action in flight; the token tells its own settle from a late one of a superseded action. */
export interface RunningPaneAction {
  kind: PaneActionKind
  token: number
}

/** A running action wins over an open: the open is a background reattach and never the label the user sees. */
export function paneActionState(running: RunningPaneAction | undefined, opening: boolean): PaneActionState {
  if (running) return running.kind
  return opening ? 'opening' : 'idle'
}

/** The single rule for a second action: only an idle pane starts one; the rest are refused. */
export function canBeginPaneAction(state: PaneActionState): boolean {
  return state === 'idle'
}

/** True while one of the user actions (not a mere open) runs. */
export function isPaneActionRunning(state: PaneActionState): state is PaneActionKind {
  return state !== 'idle' && state !== 'opening'
}

/** Only the settle that carries the running action's own token may clear it. */
export function settlesPaneAction(running: RunningPaneAction | undefined, token: number): boolean {
  return running?.token === token
}
