import { describe, expect, it } from 'vitest'
import { THEMES, isLightTheme } from '../../shared/themes'
import { BUILTINS, BUILTIN_GROUPS, groupStartOffsets, rowIndex, themeNavTarget } from './themeGroups'
import type { ThemeEntry } from './themeGroups'

const groupEntries = (label: string): ThemeEntry[] => BUILTIN_GROUPS.find((g) => g.label === label)?.entries ?? []

describe('BUILTIN_GROUPS', () => {
  it('puts_each_theme_id_in_exactly_one_group', () => {
    const ids = BUILTIN_GROUPS.flatMap((g) => g.entries.map((e) => e.key))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('covers_every_themes_key', () => {
    const ids = BUILTIN_GROUPS.flatMap((g) => g.entries.map((e) => e.key))
    expect(ids.sort()).toEqual(Object.keys(THEMES).sort())
  })

  it('lists_light_then_dark', () => {
    expect(BUILTIN_GROUPS.map((g) => g.label)).toEqual(['Light', 'Dark'])
  })

  it('fills_the_light_group_with_only_light_themes', () => {
    const light = groupEntries('Light')
    expect(light.length).toBeGreaterThan(0)
    expect(light.every((e) => e.builtin !== null && isLightTheme(e.builtin))).toBe(true)
  })

  it('fills_the_dark_group_with_only_dark_themes', () => {
    const dark = groupEntries('Dark')
    expect(dark.length).toBeGreaterThan(0)
    expect(dark.every((e) => e.builtin !== null && !isLightTheme(e.builtin))).toBe(true)
  })

  it('keeps_each_group_in_themes_key_order', () => {
    const themeOrder = Object.values(THEMES)
    expect(groupEntries('Light').map((e) => e.key)).toEqual(themeOrder.filter((t) => isLightTheme(t.id)).map((t) => t.id))
    expect(groupEntries('Dark').map((e) => e.key)).toEqual(themeOrder.filter((t) => !isLightTheme(t.id)).map((t) => t.id))
  })

  it('starts_builtins_with_the_first_light_theme_then_the_first_dark_theme', () => {
    expect(BUILTINS[0]?.key).toBe('light')
    expect(BUILTINS[groupEntries('Light').length]?.key).toBe('dark')
    expect(BUILTINS).toHaveLength(Object.keys(THEMES).length)
  })
})

describe('groupStartOffsets', () => {
  it('is_the_running_total_of_preceding_group_sizes', () => {
    expect(groupStartOffsets([{ entries: [1, 2, 3] }, { entries: [4, 5] }, { entries: [] }])).toEqual([0, 3, 5])
  })
})

describe('rowIndex', () => {
  it('walks_light_dark_then_custom_in_focus_order', () => {
    const customs: ThemeEntry[] = ['a', 'b'].map((id) => ({ key: `custom-${id}`, name: id, swatch: '#000', swatchPrimary: '#fff', builtin: null, customId: id }))
    const all = [...BUILTINS, ...customs]
    const starts = groupStartOffsets(BUILTIN_GROUPS)
    const rendered = [
      ...BUILTIN_GROUPS.flatMap((g, gi) => g.entries.map((e, i) => ({ e, index: rowIndex(gi, i, starts, BUILTINS.length) }))),
      ...customs.map((e, i) => ({ e, index: rowIndex(null, i, starts, BUILTINS.length) }))
    ]
    expect(rendered.map((r) => r.index)).toEqual(all.map((_, i) => i))
    expect(rendered.every((r) => all[r.index] === r.e)).toBe(true)
  })

  it('offsets_the_second_group_by_the_first_groups_size', () => {
    expect(rowIndex(1, 0, [0, 3], 5)).toBe(3)
  })

  it('places_custom_rows_after_every_builtin', () => {
    expect(rowIndex(null, 1, [0, 3], 5)).toBe(6)
  })
})

describe('themeNavTarget', () => {
  // Light 9 rows (flat 0-8), Dark 16 rows (flat 9-24), Custom 2 rows (flat 25-26).
  const three = [9, 16, 2]
  const two = [9, 16]

  it('stays_put_when_down_is_pressed_on_a_columns_last_row', () => {
    expect(themeNavTarget('ArrowDown', 8, three)).toBe(8)
    expect(themeNavTarget('ArrowDown', 24, three)).toBe(24)
  })

  it('stays_put_when_up_is_pressed_on_a_columns_first_row', () => {
    expect(themeNavTarget('ArrowUp', 9, three)).toBe(9)
    expect(themeNavTarget('ArrowUp', 0, three)).toBe(0)
  })

  it('moves_one_row_within_a_column_for_down_and_up', () => {
    expect(themeNavTarget('ArrowDown', 10, three)).toBe(11)
    expect(themeNavTarget('ArrowUp', 10, three)).toBe(9)
  })

  it('lands_on_the_last_light_row_when_left_is_pressed_from_row_12_of_dark', () => {
    expect(themeNavTarget('ArrowLeft', 9 + 12, two)).toBe(8)
  })

  it('keeps_the_row_index_when_right_is_pressed_from_light_row_3', () => {
    expect(themeNavTarget('ArrowRight', 3, three)).toBe(9 + 3)
  })

  it('keeps_the_row_index_when_left_is_pressed_from_dark_row_1', () => {
    expect(themeNavTarget('ArrowLeft', 10, three)).toBe(1)
  })

  it('stays_put_when_right_is_pressed_in_the_last_column', () => {
    expect(themeNavTarget('ArrowRight', 12, two)).toBe(12)
    expect(themeNavTarget('ArrowRight', 26, three)).toBe(26)
  })

  it('stays_put_when_left_is_pressed_in_the_first_column', () => {
    expect(themeNavTarget('ArrowLeft', 4, three)).toBe(4)
  })

  it('moves_from_custom_to_dark_and_clamps_the_row_when_left_is_pressed', () => {
    expect(themeNavTarget('ArrowLeft', 25 + 1, three)).toBe(9 + 1)
    expect(themeNavTarget('ArrowRight', 9 + 15, three)).toBe(25 + 1)
  })

  it('crosses_columns_for_home_and_end', () => {
    expect(themeNavTarget('Home', 20, three)).toBe(0)
    expect(themeNavTarget('End', 3, three)).toBe(26)
    expect(themeNavTarget('End', 3, two)).toBe(24)
  })

  it('returns_null_for_home_and_end_when_there_are_no_rows', () => {
    expect(themeNavTarget('Home', 0, [])).toBeNull()
    expect(themeNavTarget('End', 0, [])).toBeNull()
  })

  it('stays_put_when_the_neighbouring_column_is_empty', () => {
    expect(themeNavTarget('ArrowRight', 1, [3, 0])).toBe(1)
    expect(themeNavTarget('ArrowLeft', 0, [0, 3])).toBe(0)
  })

  it('returns_null_for_any_other_key', () => {
    expect(themeNavTarget('Enter', 3, three)).toBeNull()
    expect(themeNavTarget('a', 3, three)).toBeNull()
  })

  it('returns_null_for_an_index_outside_every_column', () => {
    expect(themeNavTarget('ArrowDown', 40, three)).toBeNull()
  })
})
