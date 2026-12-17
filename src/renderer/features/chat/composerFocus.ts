import { findComposerFocusTarget } from './composerControls.model'

/** Moves focus to the merged mode pill, or the composer's text field, inside `root`. */
export function focusComposerTarget(root: Pick<ParentNode, 'querySelector'> | null): void {
  if (root) findComposerFocusTarget(root)?.focus()
}

/** The same, looked up through the Session's pane for a caller that has only the id. */
export function focusSessionComposer(sessionId: string): void {
  focusComposerTarget(document.querySelector(`[data-session-pane="${CSS.escape(sessionId)}"]`))
}
