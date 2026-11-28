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
  // True when the user deliberately moved focus out of the tree: a pending landing must not
  // pull it back.
  isFocusElsewhere: () => boolean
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
    let frames = 0
    let settled = false

    function attempt(): void {
      cancelFrame = null
      if (mine !== generation) return
      if (deps.isFocusElsewhere()) {
        cancel()
        return
      }
      const row = deps.findRow(path)
      // Re-claims focus every frame until the scroll settles, because a row mounted mid-scroll can
      // be unmounted again by the next scroll step and take focus to `<body>` with it.
      if (row !== null && !deps.isFocused(row)) deps.focus(row)
      frames += 1
      const landed = row !== null && deps.isFocused(row)
      if ((landed && settled) || frames >= FOCUS_LANDING_MAX_FRAMES) return
      cancelFrame = deps.schedule(attempt)
    }

    cancelFrame = deps.schedule(attempt)
    return () => {
      if (mine !== generation) return
      settled = true
      cancelFrame?.()
      attempt()
    }
  }

  return { request, cancel }
}
