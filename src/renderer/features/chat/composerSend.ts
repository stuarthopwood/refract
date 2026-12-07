import type { CaretSelection } from '../voice/insertAtCaret'

/** What the mounted composer of one Session exposes to callers outside it (dictation delivery). */
export interface ComposerHandle {
  /** `overrideText` sends that text at once instead of the render-time draft. */
  send(overrideText?: string): Promise<void>
  /** The textarea's current selection. */
  selection(): CaretSelection
  restoreCaret(caret: number): void
}

const composers = new Map<string, ComposerHandle>()

/** Registers a mounted composer; the disposer leaves a newer registration for the same Session alone. */
export function registerComposer(sessionId: string, handle: ComposerHandle): () => void {
  composers.set(sessionId, handle)
  return () => {
    if (composers.get(sessionId) === handle) composers.delete(sessionId)
  }
}

export function composerFor(sessionId: string): ComposerHandle | undefined {
  return composers.get(sessionId)
}

/** The one send path: Enter, the Send button and dictation's send-on-release all go through it. False when no composer is mounted for the Session. */
export async function sendFromComposer(sessionId: string, overrideText?: string): Promise<boolean> {
  const composer = composers.get(sessionId)
  if (!composer) return false
  await composer.send(overrideText)
  return true
}
