// Lands keyboard focus on a tree row that Virtuoso may not have mounted yet. Virtuoso's own
// `scrollIntoView({ done })` fires on a scroll-idle signal that is NOT tied to the row's DOM
// commit, and a newer scroll can supersede it without ever running the older `done`. A single
// `done`-time lookup (or a single `rangeChanged` retry) therefore lost focus to `<body>` after a
// long jump, so the landing polls once per frame until the row is mounted and focused instead.
export const FOCUS_LANDING_MAX_FRAMES = 120

export interface FocusLandingDeps<Row> {
  findRow: (path: string) => Row | null
  isFocused: (row: Row) => boolean
  focus: (row: Row) => void
  // The element currently holding focus, or null when nothing real does (`document.body` counts as
  // nothing). A pending landing re-claims focus only from nothing, from the element that held
  // focus when the request began, or from a row this landing focused itself; any other element
  // (outside the tree OR another in-tree row) means the user deliberately moved focus, and the
  // landing must not pull it back.
  focusOwner: () => unknown
  schedule: (run: () => void) => () => void
}

export interface FocusLanding {
  // Returns the settle callback for THIS request; a superseded request's callback is a no-op.
  request: (path: string) => () => void
  cancel: () => void
}

export function createFocusLanding<Row>(deps: FocusLandingDeps<Row>): FocusLanding {
  let generation = 0
  let cancelFrame: (() => void) | null = null

  function cancel(): void {
    generation += 1
    cancelFrame?.()
    cancelFrame = null
  }

  function request(path: string): () => void {
    cancel()
    const mine = generation
    const origin = deps.focusOwner()
    let claimed: Row | null = null
    let frames = 0
    let settled = false
    // Set only once a settled request has landed or spent its post-settle budget; a pre-settle cap
    // leaves the request alive so a late `done` still gets a fresh budget.
    let finished = false

    function attempt(): void {
      cancelFrame = null
      if (mine !== generation || finished) return
      const row = deps.findRow(path)
      const alreadyFocused = row !== null && deps.isFocused(row)
      if (!alreadyFocused) {
        const owner = deps.focusOwner()
        if (owner !== null && owner !== origin && owner !== claimed) {
          cancel()
          return
        }
      }
      // Re-claims focus every frame until the scroll settles, because a row mounted mid-scroll can
      // be unmounted again by the next scroll step and take focus to `<body>` with it.
      if (row !== null && !alreadyFocused) {
        deps.focus(row)
        claimed = row
      }
      frames += 1
      const landed = row !== null && deps.isFocused(row)
      if (landed && settled) {
        finished = true
        return
      }
      if (frames >= FOCUS_LANDING_MAX_FRAMES) {
        if (settled) finished = true
        return
      }
      cancelFrame = deps.schedule(attempt)
    }

    cancelFrame = deps.schedule(attempt)
    return () => {
      if (mine !== generation || finished || settled) return
      settled = true
      frames = 0
      cancelFrame?.()
      attempt()
    }
  }

  return { request, cancel }
}
