// Widths, in px, of what the trailing cluster holds (size-6 buttons, w-9 agents button, gap-1) plus a 4px breathing gap.
const TIME_OR_MENU = 24
const BUTTON_WITH_GAP = 28
const AGENTS_WITH_GAP = 40
const BREATHING = 4
// Under hover:none the time and the ellipsis sit side by side, unless running agents take the time's place.
const MENU_BESIDE_TIME = 28

// Tailwind needs whole class names, so every reachable reserve (in px, on the 8px spacing grid) is listed.
const HOVER_CLASSES: Record<number, string> = {
  32: 'pr-8',
  56: 'pr-14',
  72: 'pr-18',
  88: 'pr-22',
  96: 'pr-24',
  128: 'pr-32'
}
const TOUCH_CLASSES: Record<number, string> = {
  56: '[@media(hover:none)]:pr-14',
  72: '[@media(hover:none)]:pr-18',
  88: '[@media(hover:none)]:pr-22',
  96: '[@media(hover:none)]:pr-24',
  112: '[@media(hover:none)]:pr-28',
  128: '[@media(hover:none)]:pr-32'
}
const GRID_STEP = 8

interface ClusterParts {
  /** The History button is shown (see `showsConversationsButton`). */
  history: boolean
  resume: boolean
  /** The agents button (and its count) replaces the time under hover:none. */
  agents: boolean
}

/** The exact cluster width plus breathing gap, rounded up to the spacing grid so the name never overlaps it. */
export function reservePx(parts: ClusterParts, touch: boolean): number {
  const base = touch && !parts.agents ? TIME_OR_MENU + MENU_BESIDE_TIME : TIME_OR_MENU
  const exact =
    base +
    (parts.history ? BUTTON_WITH_GAP : 0) +
    (parts.resume ? BUTTON_WITH_GAP : 0) +
    (parts.agents ? AGENTS_WITH_GAP : 0) +
    BREATHING
  return Math.ceil(exact / GRID_STEP) * GRID_STEP
}

/** The right padding that keeps a Session's name clear of the trailing buttons, for a pointer and for touch. */
export function nameReserveClass(parts: ClusterParts): string {
  return `${HOVER_CLASSES[reservePx(parts, false)]} ${TOUCH_CLASSES[reservePx(parts, true)]}`
}
