// Hide and Show each unmount the button that was pressed, which would drop focus to the page. The
// pressed control leaves a request here and the one that mounts next claims it.
export type CharacterControl = 'hide' | 'show'

interface Request {
  control: CharacterControl
  timer: ReturnType<typeof setTimeout>
}

const requests = new Map<string, Request>()

/** Puts focus in a Session's composer, for when the control a request named never mounted. */
export function focusComposer(sessionId: string): void {
  document.querySelector<HTMLElement>(`[data-session-pane="${CSS.escape(sessionId)}"] [aria-label="Message"]`)?.focus()
}

/**
 * Asks the next mounted `control` for this Session to take focus. An unclaimed request lapses after
 * `waitMs` and then runs `fallback`, so a stale request can never steal focus later.
 */
export function requestControlFocus(sessionId: string, control: CharacterControl, waitMs: number, fallback?: () => void): void {
  const previous = requests.get(sessionId)
  if (previous) clearTimeout(previous.timer)
  const timer = setTimeout(() => {
    requests.delete(sessionId)
    fallback?.()
  }, waitMs)
  requests.set(sessionId, { control, timer })
}

/** True, once, for the `control` a request named; the caller then focuses itself. */
export function claimControlFocus(sessionId: string, control: CharacterControl): boolean {
  const request = requests.get(sessionId)
  if (request?.control !== control) return false
  clearTimeout(request.timer)
  requests.delete(sessionId)
  return true
}
