import { describe, expect, it } from 'vitest'
import type { FindRow } from './findIndex'
import { LowerCaseCache, searchMessages } from './findMatcher'
import { flattenMatches, planJump, startIndex } from './flattenMatches'

const rows: FindRow[] = [
  { rowId: 'u1', kind: 'user', text: 'run the migration', turnIndex: 0 },
  { rowId: 't1', kind: 'tool', text: 'grep migration\nthree migration hits', turnIndex: 0, revealToggleId: 'tool-group:t1' },
  { rowId: 'chain:s1', kind: 'subagents', text: 'Subagents\nmigration helper', turnIndex: 1, revealToggleId: 'chain:s1', jumpId: 'a1' }
]

async function matchesFor(query: string) {
  const outcome = await searchMessages({
    count: rows.length,
    getMessage: (i) => ({ id: rows[i]!.rowId, text: rows[i]!.text, origin: 'source' }),
    query,
    matchCase: false,
    cache: new LowerCaseCache(),
    anchor: 0,
    signal: new AbortController().signal
  })
  return flattenMatches(outcome!.groups, new Map(rows.map((row) => [row.rowId, row])))
}

describe('flatten', () => {
  it('labels_each_match_with_its_rows_kind_and_carries_where_to_reveal_it', async () => {
    const flat = await matchesFor('migration')
    expect(flat.map((match) => [match.id, match.ordinal, match.kind])).toEqual([
      ['u1', 0, 'user'],
      ['t1', 0, 'tool'],
      ['t1', 1, 'tool'],
      ['chain:s1', 0, 'subagents']
    ])
    expect(flat[1]).toMatchObject({ revealToggleId: 'tool-group:t1', turnIndex: 0 })
    expect(flat[3]).toMatchObject({ revealToggleId: 'chain:s1', jumpId: 'a1', turnIndex: 1 })
    expect(flat[0]).not.toHaveProperty('revealToggleId')
  })

  it('finds_a_word_only_a_collapsed_tool_row_holds', async () => {
    const flat = await matchesFor('three')
    expect(flat.map((match) => match.id)).toEqual(['t1'])
  })
})

describe('flatten with a stale index', () => {
  it('skips_a_group_whose_row_is_missing_instead_of_defaulting_it', async () => {
    const outcome = await searchMessages({
      count: rows.length,
      getMessage: (i) => ({ id: rows[i]!.rowId, text: rows[i]!.text, origin: 'source' }),
      query: 'migration',
      matchCase: false,
      cache: new LowerCaseCache(),
      anchor: 0,
      signal: new AbortController().signal
    })
    const kept = rows.filter((row) => row.rowId !== 't1')
    const flat = flattenMatches(outcome!.groups, new Map(kept.map((row) => [row.rowId, row])))
    expect(flat.map((match) => match.id)).toEqual(['u1', 'chain:s1'])
  })
})

describe('startIndex', () => {
  it('starts_at_the_first_match_at_or_after_the_visible_message_across_mixed_kinds', async () => {
    const flat = await matchesFor('migration')
    expect(startIndex(flat, null, rows)).toBe(0)
    expect(startIndex(flat, 't1', rows)).toBe(1)
    expect(startIndex(flat, 'chain:s1', rows)).toBe(3)
  })

  it('falls_back_to_the_nearest_match_before_a_visible_message_with_no_match_after_it', async () => {
    const flat = (await matchesFor('migration')).filter((match) => match.kind !== 'subagents')
    const withLaterRow: FindRow[] = [...rows, { rowId: 'a9', kind: 'agent', text: 'nothing', turnIndex: 2 }]
    expect(startIndex(flat, 'a9', withLaterRow)).toBe(flat.length - 1)
  })
})

describe('planJump', () => {
  it('stays_put_and_reads_immediately_when_stepping_within_the_same_mounted_message', async () => {
    const tool = (await matchesFor('three'))[0]!
    expect(planJump(tool, 't1', true, false)).toEqual({ jumpId: 't1', sameMessage: true, immediate: true })
  })

  it('scrolls_when_forced_or_the_row_is_not_mounted_and_waits_for_the_landing_flash', async () => {
    const tool = (await matchesFor('three'))[0]!
    expect(planJump(tool, 't1', true, true)).toEqual({ jumpId: 't1', sameMessage: false, immediate: false })
    expect(planJump(tool, 't1', false, false).sameMessage).toBe(false)
  })

  it('jumps_a_card_to_its_message_row_and_reads_it_as_soon_as_it_mounts', async () => {
    const card = (await matchesFor('helper'))[0]!
    expect(planJump(card, undefined, false, true)).toEqual({ jumpId: 'a1', sameMessage: false, immediate: true })
  })
})
