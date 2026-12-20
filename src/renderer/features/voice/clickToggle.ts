export interface ClickToggleDeps {
  /** Resolves true once the backend accepted the recording. */
  start: () => Promise<boolean>
  stop: () => void
  /** The recording phase on this composer, read per press so a re-render needs no new toggle. */
  phase: () => 'listening' | 'transcribing' | null
}

/** Click-to-toggle for the mic button: a press during the pending start queues one stop behind it, never a second start. */
export function createClickToggle({ start, stop, phase }: ClickToggleDeps): () => void {
  let pending: Promise<boolean> | null = null
  let stopQueued = false
  return () => {
    if (stopQueued) return
    const current = phase()
    if (current === 'listening') return stop()
    if (pending) {
      stopQueued = true
      const accepted = pending
      void accepted.then((started) => {
        stopQueued = false
        if (started) stop()
      })
      return
    }
    if (current === 'transcribing') return
    const started = start()
    pending = started
    void started.then(() => {
      if (pending === started) pending = null
    })
  }
}
