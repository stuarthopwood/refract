import { useRightPaneStore } from '@/state/right-pane-store'

/**
 * Focuses the composer for a request the panel has not served, one tick later (child effects run before the shell's own focus
 * effect, which would overwrite it). The request is marked served only after the focus ran: the panel remounts on every tab
 * switch, so a request cancelled by an unmount must be served again by the next mount, while a served one must not refocus.
 * Returns the cleanup that cancels a pending focus.
 */
export function scheduleSideChatFocus(requestId: number, focus: () => void): () => void {
  if (requestId === 0 || requestId === useRightPaneStore.getState().sideChatFocusServedId) return () => undefined
  const timer = setTimeout(() => {
    focus()
    useRightPaneStore.setState({ sideChatFocusServedId: requestId })
  }, 0)
  return () => clearTimeout(timer)
}
