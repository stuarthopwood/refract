import { describe, expect, it } from 'vitest'
import { DEFAULT_TRANSCRIPT_DISPLAY } from '../../../../shared/transcriptDisplay'
import type { SubagentSummary, TranscriptItem } from '../../../../shared/model'
import { subagentItem, subagentSummary } from '../../subagents/viewModel/testFixtures'
import { buildFindIndex } from './findIndex'

const display = { ...DEFAULT_TRANSCRIPT_DISPLAY, thinking: true, toolCalls: true }
const user = (id: string, text: string) => ({ kind: 'user', id, text, at: 1 }) as TranscriptItem
const reply = (id: string, text: string) => ({ kind: 'assistant-text', id, text, streaming: false }) as TranscriptItem
const tool = (over: Record<string, unknown>) =>
  ({ kind: 'tool', id: 't1', toolCallId: 'c1', tool: 'read', target: 'src/a.ts', status: 'done', startedAt: 1, ...over }) as TranscriptItem

const noSummaries: SubagentSummary[] = []

const rowWith = (items: TranscriptItem[], word: string, shown = display) =>
  buildFindIndex(items, shown, []).find((row) => row.text.includes(word))

describe('buildFindIndex', () => {
  it('finds_a_word_only_a_collapsed_tool_row_holds_and_names_the_disclosure_that_opens_it', () => {
    const row = rowWith([user('u1', 'go'), tool({ id: 't9', tool: 'grep', target: 'needle', output: 'zebrafish' })], 'zebrafish')
    expect(row).toMatchObject({ rowId: 't9', kind: 'tool', revealToggleId: 'tool-group:t9' })
  })

  it('finds_a_word_only_on_a_later_line_of_a_bash_output', () => {
    const row = rowWith([user('u1', 'go'), tool({ id: 't9', tool: 'bash', target: 'pnpm test', output: 'starting\nrunning\nzebrafish failed' })], 'zebrafish')
    expect(row).toMatchObject({ rowId: 't9', kind: 'tool', revealToggleId: 'tool-group:t9' })
  })

  it('names_the_group_disclosure_and_each_nested_call_for_a_tool_group', () => {
    const items = [user('u1', 'go'), tool({ id: 'g1', output: 'alpha' }), tool({ id: 'g2', toolCallId: 'c2', output: 'wombat' })]
    const row = rowWith(items, 'wombat')
    expect(row?.kind).toBe('tool')
    expect(row?.revealToggleId).toBe(`tool-group:${row?.rowId}`)
    expect(row?.revealNestedToggleIds).toEqual(['tool:g1', 'tool:g2'])
  })

  it('finds_a_word_only_a_notice_holds', () => {
    const row = rowWith([user('u1', 'go'), { kind: 'notice', id: 'n1', level: 'info', text: 'Context compacted quokka' }], 'quokka')
    expect(row).toMatchObject({ rowId: 'n1', kind: 'notice' })
  })

  it('finds_a_word_only_an_ask_row_holds', () => {
    const ask = tool({
      id: 'a1',
      tool: 'ask',
      target: '',
      args: { questions: [{ id: 'q1', question: 'Which narwhal database?', options: [{ label: 'Postgres' }] }] }
    })
    expect(rowWith([user('u1', 'go'), ask], 'narwhal')).toMatchObject({ rowId: 'a1', kind: 'ask' })
  })

  it('finds_a_subagent_stage_word_on_the_card_and_names_its_chain_disclosure', () => {
    const items = [user('u1', 'go'), subagentItem({ name: 'Zorblax' })]
    const summaries = [subagentSummary({ nameOrTask: 'Zorblax', id: 'call1:Zorblax' })]
    const rows = buildFindIndex(items, display, summaries)
    const card = rows.find((row) => row.kind === 'subagents')
    expect(card?.text).toContain('Zorblax')
    expect(card?.revealToggleId).toBe(card?.rowId)
    expect(card?.rowId.startsWith('chain:')).toBe(true)
    expect(card?.jumpId).toBe('u1')
  })

  it('leaves_out_rows_the_transcript_hides', () => {
    const items = [user('u1', 'go'), tool({ id: 't9', output: 'zebrafish' })]
    expect(rowWith(items, 'zebrafish', { ...display, toolCalls: false })).toBeUndefined()
  })

  it('searches_thinking_only_when_it_is_shown', () => {
    const items = [user('u1', 'go'), { kind: 'thinking', id: 'k1', text: 'pondering platypus', streaming: false } as TranscriptItem]
    expect(rowWith(items, 'platypus')).toBeDefined()
    expect(rowWith(items, 'platypus', { ...display, thinking: false })).toBeUndefined()
  })

  it('records_the_turn_each_row_belongs_to', () => {
    const rows = buildFindIndex([user('u1', 'one'), reply('a1', 'x'), user('u2', 'two'), reply('a2', 'y')], display, [])
    expect(rows.map((row) => [row.rowId, row.turnIndex])).toEqual([['u1', 0], ['a1', 0], ['u2', 1], ['a2', 1]])
  })

  it('builds_a_large_transcript_once_and_serves_repeat_searches_from_the_same_index', () => {
    const items: TranscriptItem[] = []
    for (let i = 0; i < 1250; i += 1) {
      items.push(user(`u${i}`, `question ${i}`), reply(`a${i}`, `answer ${i}`), tool({ id: `t${i}`, toolCallId: `c${i}`, output: `out ${i}` }), { kind: 'notice', id: `n${i}`, level: 'info', text: `note ${i}` })
    }
    const first = buildFindIndex(items, display, noSummaries)
    expect(first.length).toBeGreaterThanOrEqual(5000)
    expect(buildFindIndex(items, display, noSummaries)).toBe(first)
    expect(buildFindIndex([...items], display, noSummaries)).not.toBe(first)
  })
})
