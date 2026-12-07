/**
 * After a re-check ends with every step passed, the Re-check button unmounts and focus falls to <body>, which a
 * keyboard or screen-reader user cannot recover from. Move it to the screen's heading, but only when focus really was
 * lost: if the developer already moved on (for example into the Add project button), leave it alone.
 */
export function shouldFocusReadinessRoot(state: { wasRechecking: boolean; rechecking: boolean; allPass: boolean; focusLost: boolean }): boolean {
  return state.wasRechecking && !state.rechecking && state.allPass && state.focusLost
}

/** Focus is lost when nothing, or only <body>, holds it. */
export function isFocusLost(active: Element | null, body: Element | null): boolean {
  return active === null || active === body
}
