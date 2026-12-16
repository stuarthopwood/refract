import type { TranscriptItem } from '../../shared/model'
import type { VoiceTurn } from '../../shared/ipc-voice'
import { voiceTurnItemId } from '../../shared/voiceLive'

/** A notice the merge places by its own time, since a notice carries none. */
export interface TimedItem {
  at: number
  item: TranscriptItem
}

// Keyed by the stored turn, so a transcript patch reuses the same row object and the memoised row does not re-render.
const itemByTurn = new WeakMap<VoiceTurn, TranscriptItem>()

/** A stored Live turn as a chat notice; its id names the speaker and stays clear of every OMP item id. */
export function voiceTurnItem(turn: VoiceTurn): TranscriptItem {
  let item = itemByTurn.get(turn)
  if (!item) {
    item = { kind: 'notice', id: voiceTurnItemId(turn.role === 'user' ? 'voice-user' : 'voice-agent', turn.id), level: 'info', text: turn.text }
    itemByTurn.set(turn, item)
  }
  return item
}

/**
 * Interleaves timed notices into the OMP items. An item without its own time (a reply) inherits the last timed item before it,
 * and at a tie the existing item comes first, so the notices never reorder or edit what OMP wrote.
 */
export function mergeTimed(items: TranscriptItem[], timed: TimedItem[]): TranscriptItem[] {
  if (timed.length === 0) return items
  const ordered = [...timed].sort((a, b) => a.at - b.at)

  const result: TranscriptItem[] = []
  let cursor = 0
  let clock = Number.NEGATIVE_INFINITY
  for (const { at: turnAt, item: inserted } of ordered) {
    while (cursor < items.length) {
      const item = items[cursor]!
      const at = item.kind === 'user' ? item.at : clock
      if (at > turnAt) break
      clock = at
      result.push(item)
      cursor += 1
    }
    result.push(inserted)
  }
  result.push(...items.slice(cursor))
  return result
}

/** Interleaves stored voice turns, and any other timed Live notices, into the OMP items by time; a turn id seen twice is placed once. */
export function mergeVoiceTurns(items: TranscriptItem[], turns: VoiceTurn[], notices: TimedItem[] = []): TranscriptItem[] {
  const seen = new Set<string>()
  const unique = turns.filter((turn) => !seen.has(turn.id) && seen.add(turn.id))
  return mergeTimed(items, [...unique.map((turn) => ({ at: turn.at, item: voiceTurnItem(turn) })), ...notices])
}
