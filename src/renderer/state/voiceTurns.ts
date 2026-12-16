import type { TranscriptItem } from '../../shared/model'
import type { VoiceTurn } from '../../shared/ipc-voice'
import type { VoiceTurnItem } from '../../shared/voiceLive'

/** A stored Live turn as a chat item; the prefix keeps its id clear of every OMP item id. */
export function voiceTurnItem(turn: VoiceTurn): VoiceTurnItem {
  return { kind: turn.role === 'user' ? 'voice-user' : 'voice-agent', id: `voice:${turn.id}`, text: turn.text, at: turn.at }
}

/**
 * Interleaves stored voice turns into the OMP items by time. An item without its own time (a reply) inherits the last timed item before it,
 * and at a tie the existing item comes first, so the turns never reorder or edit what OMP wrote.
 */
export function mergeVoiceTurns(items: TranscriptItem[], turns: VoiceTurn[]): (TranscriptItem | VoiceTurnItem)[] {
  if (turns.length === 0) return items
  const seen = new Set<string>()
  const ordered = turns.filter((turn) => !seen.has(turn.id) && seen.add(turn.id)).sort((a, b) => a.at - b.at)

  const result: (TranscriptItem | VoiceTurnItem)[] = []
  let cursor = 0
  let clock = Number.NEGATIVE_INFINITY
  const place = (turn: VoiceTurn): void => {
    while (cursor < items.length) {
      const item = items[cursor]!
      const at = item.kind === 'user' ? item.at : clock
      if (at > turn.at) break
      clock = at
      result.push(item)
      cursor += 1
    }
    result.push(voiceTurnItem(turn))
  }
  ordered.forEach(place)
  result.push(...items.slice(cursor))
  return result
}
