import { describe, expect, it } from 'vitest'
import type { FindRow } from './findIndex'
import { LowerCaseCache, searchMessages } from './findMatcher'
import { flattenMatches } from './flattenMatches'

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
