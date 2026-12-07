export interface CaretSelection {
  start: number
  end: number
}

export interface InsertResult {
  text: string
  /** Index just past the inserted text and any separating space added after it, so the next typed word starts clean. */
  caret: number
}

/** Puts `insert` over `selection`, adding a single space only where a neighbour is not already whitespace. */
export function insertAtCaret(text: string, selection: CaretSelection, insert: string): InsertResult {
  const a = Math.min(Math.max(selection.start, 0), text.length)
  const b = Math.min(Math.max(selection.end, 0), text.length)
  const start = Math.min(a, b)
  const end = Math.max(a, b)
  if (insert === '') return { text, caret: start }
  const before = text.slice(0, start)
  const after = text.slice(end)
  const lead = before !== '' && !/\s$/.test(before) ? ' ' : ''
  const trail = after !== '' && !/^\s/.test(after) ? ' ' : ''
  const middle = lead + insert + trail
  return { text: before + middle + after, caret: start + middle.length }
}
