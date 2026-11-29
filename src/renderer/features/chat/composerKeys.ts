interface ChordEvent {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

/**
 * Ctrl/Cmd+Z in an empty composer: the one chord that may bring back a draft Esc cleared. Shift (redo), Alt, or any text in the box
 * fall through to the browser's own undo, which must keep working for the text being typed.
 */
export function isRestoreChord(event: ChordEvent, text: string): boolean {
  return (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z' && text === ''
}
