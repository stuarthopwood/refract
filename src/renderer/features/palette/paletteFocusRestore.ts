/** An invoker inside an area the action just made `inert` (a collapsed Session list) accepts `focus()` and keeps nothing. */
export function canRefocusInvoker(invoker: HTMLElement | null): invoker is HTMLElement {
  return invoker !== null && invoker.isConnected && invoker.closest('[inert]') === null
}

/** After a palette action: a stranded focus goes back to the invoker, or to `fallback` when the action made the invoker inert. */
export function recoverStrandedFocus(input: { active: Element | null; body: Element | null; invoker: HTMLElement | null; fallback: () => void }): void {
  const { active, body, invoker, fallback } = input
  if (active !== null && active !== body && active.isConnected) return
  if (canRefocusInvoker(invoker)) invoker.focus()
  else fallback()
}
