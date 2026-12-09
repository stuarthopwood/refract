// Widths, in px, of what the trailing cluster holds (size-6 buttons, w-9 agents button, gap-1) plus a 4px breathing gap.
const TIME_OR_MENU = 24
const BUTTON_WITH_GAP = 28
const AGENTS_WITH_GAP = 40
const BREATHING = 4
// Under hover:none the time and the ellipsis sit side by side, unless running agents take the time's place.
const MENU_BESIDE_TIME = 28

// Tailwind needs whole class names, so every reachable reserve (in 4px units) is listed.
const HOVER_CLASSES: Record<number, string> = {
  7: 'pr-7',
  14: 'pr-14',
  17: 'pr-17',
  21: 'pr-21',
  24: 'pr-24',
  31: 'pr-31'
}
const TOUCH_CLASSES: Record<number, string> = {
  7: '[@media(hover:none)]:pr-7',
  14: '[@media(hover:none)]:pr-14',
  17: '[@media(hover:none)]:pr-17',
  21: '[@media(hover:none)]:pr-21',
  24: '[@media(hover:none)]:pr-24',
  28: '[@media(hover:none)]:pr-28',
  31: '[@media(hover:none)]:pr-31'
}

interface ClusterParts {
  /** The History button is shown (see `showsConversationsButton`). */
  history: boolean
  resume: boolean
  /** The agents button (and its count) replaces the time under hover:none. */
  agents: boolean
}

function reservePx(parts: ClusterParts, touch: boolean): number {
  const base = touch && !parts.agents ? TIME_OR_MENU + MENU_BESIDE_TIME : TIME_OR_MENU
  return (
    base +
    (parts.history ? BUTTON_WITH_GAP : 0) +
    (parts.resume ? BUTTON_WITH_GAP : 0) +
    (parts.agents ? AGENTS_WITH_GAP : 0) +
    BREATHING
  )
}

/** The right padding that keeps a Session's name clear of the trailing buttons, for a pointer and for touch. */
export function nameReserveClass(parts: ClusterParts): string {
  return `${HOVER_CLASSES[reservePx(parts, false) / 4]} ${TOUCH_CLASSES[reservePx(parts, true) / 4]}`
}
