import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TRANSCRIPT_DISPLAY } from '../../../../shared/transcriptDisplay'
import type { SubagentSummary, TranscriptItem } from '../../../../shared/model'
import { assistantText, subagentItem, subagentSummary } from '../../subagents/viewModel/testFixtures'
import { buildFindIndex, resetFindIndexCachesForTests } from './findIndex'
import { itemSearchText } from './sourceText'
import type * as SourceTextModule from './sourceText'

vi.mock('./sourceText', async (importOriginal) => {
  const actual = await importOriginal<typeof SourceTextModule>()
  return { ...actual, itemSearchText: vi.fn(actual.itemSearchText) }
})

beforeEach(() => {
  resetFindIndexCachesForTests()
  vi.mocked(itemSearchText).mockClear()
})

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

  it('turns_a_run_of_concern_advisories_into_one_notice_row_with_every_members_text', () => {
    const advisory = (id: string, text: string, guidance?: string) => ({ kind: 'advisory', id, severity: 'concern', text, ...(guidance ? { guidance } : {}) }) as TranscriptItem
    const rows = buildFindIndex([user('u1', 'go'), advisory('v1', 'alpha concern', 'try x'), advisory('v2', 'beta concern')], display, [])
    expect(rows.filter((row) => row.rowId !== 'u1')).toEqual([{ rowId: 'v1', kind: 'notice', text: 'alpha concern\ntry x\nbeta concern', turnIndex: 0 }])
  })

  it('falls_back_to_the_turns_first_item_when_a_turn_with_no_user_message_holds_only_a_subagents_card', () => {
    const items = [subagentItem({ name: 'Zorblax' })]
    const card = buildFindIndex(items, display, [subagentSummary({ nameOrTask: 'Zorblax' })]).find((row) => row.kind === 'subagents')
    expect(card?.jumpId).toBe('call1:Zorblax')
  })

  describe('the Subagents card', () => {
    const stageOf = (index: number, names: string[]) => [
      ...names.map((name, specIndex) => subagentItem({ name, id: `c${index}:${name}`, toolCallId: `c${index}`, messageId: `m${index}`, specIndex })),
      assistantText(`gap${index}`)
    ]
    const summariesOf = (index: number, names: string[]) =>
      names.map((name, specIndex) => subagentSummary({ nameOrTask: name, id: `c${index}:${name}`, toolCallId: `c${index}`, specIndex }))

    it('lists_the_header_stats_stage_heading_and_each_agent_name_one_per_line', () => {
      const items = [user('u1', 'go'), ...stageOf(0, ['Alpha', 'Beta'])]
      const card = buildFindIndex(items, display, summariesOf(0, ['Alpha', 'Beta'])).find((row) => row.kind === 'subagents')
      expect(card?.text.split('\n')).toEqual(['Subagents', '1 stage, 2 agents', 'Stage 1', 'Alpha, Beta', 'Alpha', 'Beta'])
    })

    it('is_the_only_row_that_names_a_stage_and_opens_every_settled_collapsed_stage', () => {
      const items = [user('u1', 'go'), ...stageOf(0, ['Alpha']), ...stageOf(1, ['Beta'])]
      const rows = buildFindIndex(items, display, [...summariesOf(0, ['Alpha']), ...summariesOf(1, ['Beta'])])
      const card = rows.find((row) => row.kind === 'subagents')
      expect(card).toMatchObject({ rowId: 'chain:stage:c0:Alpha', revealToggleId: 'chain:stage:c0:Alpha', revealNestedToggleIds: ['card:stage:c0:Alpha', 'card:stage:c1:Beta'] })
      expect(rows.filter((row) => row !== card).some((row) => JSON.stringify(row).includes('stage:'))).toBe(false)
    })

    it('opens_the_fold_row_and_each_stage_inside_it_beyond_eight_stages', () => {
      const items: TranscriptItem[] = [user('u1', 'go')]
      const summaries: SubagentSummary[] = []
      for (let i = 0; i < 10; i += 1) {
        items.push(...stageOf(i, ['Agent']))
        summaries.push(...summariesOf(i, ['Agent']))
      }
      const card = buildFindIndex(items, display, summaries).find((row) => row.kind === 'subagents')
      expect(card?.revealNestedToggleIds).toEqual([
        'fold:stage:c0:Agent',
        ...[0, 1, 2, 3, 4].map((i) => `card:stage:c${i}:Agent`),
        ...[5, 6, 7, 8, 9].map((i) => `card:stage:c${i}:Agent`)
      ])
    })
  })

  describe('caching', () => {
    const transcript = [user('u1', 'one'), reply('a1', 'x'), user('u2', 'two'), reply('a2', 'y')]
    const readIds = () => vi.mocked(itemSearchText).mock.calls.map(([item]) => item.id)

    it('reads_only_the_last_turn_again_when_one_item_is_appended', () => {
      buildFindIndex(transcript, display, noSummaries)
      vi.mocked(itemSearchText).mockClear()
      buildFindIndex([...transcript, reply('a3', 'z')], display, noSummaries)
      expect(readIds()).toEqual(['u2', 'a2', 'a3'])
    })

    it('reads_nothing_again_when_rebuilt_from_the_same_items_in_a_new_array', () => {
      buildFindIndex(transcript, display, noSummaries)
      vi.mocked(itemSearchText).mockClear()
      buildFindIndex([...transcript], display, noSummaries)
      expect(readIds()).toEqual([])
    })

    it('rebuilds_every_turn_when_the_thinking_display_setting_changes', () => {
      const items = [...transcript, { kind: 'thinking', id: 'k1', text: 'pondering', streaming: false } as TranscriptItem]
      expect(buildFindIndex(items, display, noSummaries).some((row) => row.rowId === 'k1')).toBe(true)
      vi.mocked(itemSearchText).mockClear()
      const rows = buildFindIndex(items, { ...display, thinking: false }, noSummaries)
      expect(readIds()).toEqual(expect.arrayContaining(['u1', 'a1', 'u2', 'a2']))
      expect(rows.some((row) => row.rowId === 'k1')).toBe(false)
    })

    it('rebuilds_every_turn_when_the_tool_call_display_setting_changes', () => {
      const items = [...transcript, tool({ id: 't9', output: 'zebrafish' })]
      expect(buildFindIndex(items, display, noSummaries).some((row) => row.rowId === 't9')).toBe(true)
      vi.mocked(itemSearchText).mockClear()
      const rows = buildFindIndex(items, { ...display, toolCalls: false }, noSummaries)
      expect(readIds()).toEqual(expect.arrayContaining(['u1', 'a1', 'u2', 'a2']))
      expect(rows.some((row) => row.rowId === 't9')).toBe(false)
    })
  })
})
