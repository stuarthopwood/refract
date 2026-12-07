import type { FindRow } from './findIndex'
import type { MessageMatchGroup } from './findMatcher'
import type { FlatMatch } from './useChatFind'

/** Turns the matcher's groups into the result list, carrying each row's kind and where to reveal it. A group whose
 * row is no longer in the index (the transcript changed mid-search) is dropped. */
export function flattenMatches(groups: readonly MessageMatchGroup[], byId: ReadonlyMap<string, FindRow>): FlatMatch[] {
  const flat: FlatMatch[] = []
  for (const group of groups) {
    const row = byId.get(group.id)
    if (!row) continue
    group.spans.forEach((_span, ordinal) => {
      const snippet = group.snippets[ordinal]
      if (!snippet) return
      flat.push({
        id: group.id,
        ordinal,
        kind: row.kind,
        turnIndex: row.turnIndex,
        snippet,
        ...(row.revealToggleId !== undefined ? { revealToggleId: row.revealToggleId } : {}),
        ...(row.revealNestedToggleIds !== undefined ? { revealNestedToggleIds: row.revealNestedToggleIds } : {}),
        ...(row.jumpId !== undefined ? { jumpId: row.jumpId } : {})
      })
    })
  }
  return flat
}

/** The index of the first match at or after the topmost visible message, else the nearest before it. */
export function startIndex(list: readonly FlatMatch[], currentMessageId: string | null, rows: readonly FindRow[]): number {
  const order = new Map(rows.map((row, position) => [row.rowId, position]))
  const anchor = (currentMessageId !== null ? order.get(currentMessageId) : undefined) ?? 0
  const at = list.findIndex((match) => (order.get(match.id) ?? 0) >= anchor)
  return at >= 0 ? at : list.length - 1
}

export interface JumpPlan {
  /** The row to scroll to, or skip scrolling when the match is already in the message the cursor is on. */
  jumpId: string
  sameMessage: boolean
  /** Read the range as soon as it mounts: no landing flash is coming. */
  immediate: boolean
}

/** Decides whether stepping to `match` scrolls, and whether the highlight can be read without waiting for the flash. */
export function planJump(match: FlatMatch, previousId: string | undefined, rowMounted: boolean, force: boolean): JumpPlan {
  const sameMessage = !force && previousId === match.id && rowMounted
  // A card that is not a message row never carries the landing flash, so it is read as soon as it mounts.
  return { jumpId: match.jumpId ?? match.id, sameMessage, immediate: sameMessage || match.jumpId !== undefined }
}
