import { useEffect } from 'react'
import { useDraftStore } from '@/state/draft-store'
import { isRestoreChord } from './composerKeys'

export const DRAFT_CLEARED_ANNOUNCEMENT = 'Draft cleared. Press Ctrl+Z to restore.'
export const DRAFT_RESTORED_ANNOUNCEMENT = 'Draft restored.'

interface RestoreKeyEvent {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  preventDefault(): void
}

/** What the Esc-clear and Ctrl+Z-restore glue touches, injected so the sequencing is testable without a DOM. */
export interface EscapeClearPorts {
  clearForEscape(): boolean
  restoreEscapeCleared(): string | null
  announce(message: string): void
  showCue(): void
  hideCue(): void
}

/** Esc in the composer: clears the draft into the store's stash, then tells assistive tech and shows the visible cue. False when there was nothing to clear. */
export function clearDraftWithEscape(ports: EscapeClearPorts): boolean {
  if (!ports.clearForEscape()) return false
  ports.announce(DRAFT_CLEARED_ANNOUNCEMENT)
  ports.showCue()
  return true
}

/**
 * Ctrl/Cmd+Z in the emptied composer: restores the Esc-cleared draft and returns its text. Null when the chord is not a restore or there
 * is nothing to restore; only a real restore calls `preventDefault`, so every other Ctrl+Z stays the browser's own undo.
 */
export function restoreDraftWithChord(event: RestoreKeyEvent, text: string, ports: EscapeClearPorts): string | null {
  if (!isRestoreChord(event, text)) return null
  const restored = ports.restoreEscapeCleared()
  if (restored === null) return null
  event.preventDefault()
  ports.hideCue()
  ports.announce(DRAFT_RESTORED_ANNOUNCEMENT)
  return restored
}

/** The cleanup that drops a Session's Esc stash when the composer leaves it, so Ctrl+Z after switching away and back cannot revive that draft. */
export function discardEscapeStashOnLeave(sessionId: string): () => void {
  return () => useDraftStore.getState().discardEscapeCleared(sessionId)
}

/** Runs the discard when `sessionId` changes (the previous Session's stash goes) and on unmount. */
export function useDiscardEscapeStashOnLeave(sessionId: string): void {
  useEffect(() => discardEscapeStashOnLeave(sessionId), [sessionId])
}
