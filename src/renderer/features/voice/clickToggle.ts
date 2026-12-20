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
    // The recording may already be past the start while its promise has not settled; only a resting phase queues behind it.
    if (current === 'transcribing') return
    if (pending) {
      stopQueued = true
      const queuedStop = (started: boolean): void => {
        stopQueued = false
        if (started) stop()
      }
      void pending.then(queuedStop, () => queuedStop(false))
      return
    }
    const started = start()
    pending = started
    const clear = (): void => {
      if (pending === started) pending = null
    }
    void started.then(clear, clear)
  }
}
