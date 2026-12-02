import { THEMES, isLightTheme } from '../../shared/themes'
import type { ThemeId } from '../../shared/themes'

export interface ThemeEntry {
  key: string
  name: string
  swatch: string
  swatchPrimary: string
  builtin: ThemeId | null
  customId: string | null
}

export interface BuiltinGroup {
  label: string
  entries: ThemeEntry[]
}

const toEntry = (t: (typeof THEMES)[ThemeId]): ThemeEntry => ({ key: t.id, name: t.name, swatch: t.swatch, swatchPrimary: t.swatchPrimary, builtin: t.id, customId: null })

const THEME_LIST = Object.values(THEMES)

/** Light then dark, each in `THEMES` order (#2172); the picker and profile menu render the groups, arrow keys walk `builtins`. */
export const BUILTIN_GROUPS: BuiltinGroup[] = [
  { label: 'Light', entries: THEME_LIST.filter((t) => isLightTheme(t.id)).map(toEntry) },
  { label: 'Dark', entries: THEME_LIST.filter((t) => !isLightTheme(t.id)).map(toEntry) }
]

export const BUILTINS: ThemeEntry[] = BUILTIN_GROUPS.flatMap((g) => g.entries)

/** Index of each group's first row in the flat arrow-key order, so a row's focus index is `starts[g] + i`. */
export function groupStartOffsets(groups: ReadonlyArray<{ entries: readonly unknown[] }>): number[] {
  const starts: number[] = []
  let next = 0
  for (const group of groups) {
    starts.push(next)
    next += group.entries.length
  }
  return starts
}

/** Focus index of a row: built-in groups offset by `starts`, customs follow every built-in (`groupIndex` null). */
export function rowIndex(groupIndex: number | null, i: number, starts: readonly number[], builtinsLength: number): number {
  return (groupIndex === null ? builtinsLength : (starts[groupIndex] ?? 0)) + i
}

/**
 * Flat index the picker moves to for `key`, or null when the key is not navigation. `columnLengths` is each rendered
 * column's row count in DOM order. Up and Down stay inside a column, Left and Right keep the row index (clamped to the
 * target column's last row), and nothing wraps; moving to the row already focused returns that same index (FR-353).
 */
export function themeNavTarget(key: string, flatIndex: number, columnLengths: readonly number[]): number | null {
  const total = columnLengths.reduce((sum, length) => sum + length, 0)
  if (key === 'Home') return total > 0 ? 0 : null
  if (key === 'End') return total > 0 ? total - 1 : null
  let start = 0
  for (let column = 0; column < columnLengths.length; column++) {
    const length = columnLengths[column] ?? 0
    if (flatIndex >= start + length) {
      start += length
      continue
    }
    const row = flatIndex - start
    if (key === 'ArrowDown') return row + 1 < length ? flatIndex + 1 : flatIndex
    if (key === 'ArrowUp') return row > 0 ? flatIndex - 1 : flatIndex
    if (key !== 'ArrowRight' && key !== 'ArrowLeft') return null
    const neighbour = column + (key === 'ArrowRight' ? 1 : -1)
    const neighbourLength = columnLengths[neighbour] ?? 0
    if (neighbourLength === 0) return flatIndex
    const neighbourStart = neighbour > column ? start + length : start - neighbourLength
    return neighbourStart + Math.min(row, neighbourLength - 1)
  }
  return null
}
