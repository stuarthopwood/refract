import type { FindRow } from './findIndex'
import type { MessageMatchGroup } from './findMatcher'
import type { FlatMatch } from './useChatFind'

/** Turns the matcher's groups into the result list, carrying each row's kind and where to reveal it. */
export function flattenMatches(groups: readonly MessageMatchGroup[], byId: ReadonlyMap<string, FindRow>): FlatMatch[] {
  const flat: FlatMatch[] = []
  for (const group of groups) {
    const row = byId.get(group.id)
    group.spans.forEach((_span, ordinal) => {
      const snippet = group.snippets[ordinal]
      if (!snippet) return
      flat.push({
        id: group.id,
        ordinal,
        kind: row?.kind ?? 'agent',
        turnIndex: row?.turnIndex ?? 0,
        snippet,
        ...(row?.revealToggleId !== undefined ? { revealToggleId: row.revealToggleId } : {}),
        ...(row?.revealNestedToggleIds !== undefined ? { revealNestedToggleIds: row.revealNestedToggleIds } : {}),
        ...(row?.jumpId !== undefined ? { jumpId: row.jumpId } : {})
      })
    })
  }
  return flat
}
