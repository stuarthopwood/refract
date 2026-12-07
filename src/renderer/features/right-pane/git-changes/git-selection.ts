import type { GitChangesGroupKind } from '../../../../shared/model'

/** The rows picked in ONE group (#1839, FR-321). `anchor` is where Shift+click and Shift+Arrow measure from. */
export interface GitSelection {
  group: GitChangesGroupKind | null
  paths: readonly string[]
  anchor: string | null
}

export const EMPTY_SELECTION: GitSelection = { group: null, paths: [], anchor: null }

export const isSelected = (selection: GitSelection, group: GitChangesGroupKind, path: string): boolean =>
  selection.group === group && selection.paths.includes(path)

/** A plain click opens the diff, clears the selection and moves the anchor; it never opens the selection bar. */
export function clickRow(group: GitChangesGroupKind, path: string): GitSelection {
  return { group, paths: [], anchor: path }
}

/** Ctrl+click and Space. A row in another group starts a fresh selection, so one selection never spans groups. */
export function toggle(selection: GitSelection, group: GitChangesGroupKind, path: string): GitSelection {
  if (selection.group !== group) return { group, paths: [path], anchor: path }
  const paths = selection.paths.includes(path) ? selection.paths.filter((p) => p !== path) : [...selection.paths, path]
  return { group, paths, anchor: path }
}

/** Shift+click: every row between the anchor and `path` in the group's visible order. */
export function range(selection: GitSelection, group: GitChangesGroupKind, path: string, ordered: readonly string[]): GitSelection {
  const anchor = selection.group === group ? selection.anchor : null
  const from = anchor === null ? -1 : ordered.indexOf(anchor)
  const to = ordered.indexOf(path)
  if (from < 0 || to < 0) return { group, paths: [path], anchor: path }
  const [start, end] = from <= to ? [from, to] : [to, from]
  return { group, paths: ordered.slice(start, end + 1), anchor }
}

/** Shift+Arrow: grows or shrinks the range one visible row from `focused`; `target` is the row to focus next. */
export function extend(
  selection: GitSelection,
  group: GitChangesGroupKind,
  ordered: readonly string[],
  focused: string,
  direction: 1 | -1
): { selection: GitSelection; target: string | null } {
  const next = ordered[ordered.indexOf(focused) + direction]
  if (next === undefined || ordered.indexOf(focused) < 0) return { selection, target: null }
  const anchored: GitSelection = selection.group === group && selection.anchor !== null ? selection : { group, paths: [], anchor: focused }
  return { selection: range(anchored, group, next, ordered), target: next }
}

/** Whether `current` is a different, non-empty pick than `acted`: a Stage that outlived its own refresh must not clear what the user chose since. */
export function isReplacedSelection(current: GitSelection, group: GitChangesGroupKind, acted: readonly string[]): boolean {
  if (current.group === null || current.paths.length === 0) return false
  return current.group !== group || current.paths.length !== acted.length || current.paths.some((path) => !acted.includes(path))
}

/** Drops paths a refresh removed from the group, and the whole selection when nothing is left. */
export function reconcile(selection: GitSelection, present: Record<GitChangesGroupKind, readonly { path: string }[]> | null): GitSelection {
  if (selection.group === null) return selection
  const live = new Set((present?.[selection.group] ?? []).map((entry) => entry.path))
  const paths = selection.paths.filter((path) => live.has(path))
  if (paths.length === 0) return selection.paths.length === 0 && selection.anchor !== null && live.has(selection.anchor) ? selection : EMPTY_SELECTION
  if (paths.length === selection.paths.length) return selection
  return { group: selection.group, paths, anchor: selection.anchor !== null && live.has(selection.anchor) ? selection.anchor : paths[0]! }
}
