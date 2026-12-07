import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '../../../../shared/model'
import { itemSearchText, sourceTextById } from './sourceText'

const items: TranscriptItem[] = [
  { kind: 'user', id: 'u1', text: 'The developer asks you to do this step yourself.\n> Run the migration', at: 1, source: { kind: 'checklist-item', checklistId: 'p1', itemId: 'i1', action: 'complete' } },
  { kind: 'user', id: 'u2', text: 'hello', at: 2 },
  { kind: 'assistant-text', id: 'a1', text: 'done' } as TranscriptItem
]

describe('sourceTextById', () => {
  it('find_searches_the_complete_phrase_not_the_quoted_envelope', () => {
    const text = sourceTextById(items)
    expect(text.get('u1')).toBe('Asked the agent to complete this step')
    expect(text.get('u1')).not.toContain('Run the migration')
  })

  it('keeps_ordinary_user_and_agent_text', () => {
    const text = sourceTextById(items)
    expect(text.get('u2')).toBe('hello')
    expect(text.get('a1')).toBe('done')
  })
})

const show = { showThinking: true }
const hide = { showThinking: false }
const tool = (over: Record<string, unknown>) =>
  ({ kind: 'tool', id: 't1', toolCallId: 'c1', tool: 'read', target: 'src/a.ts', status: 'done', startedAt: 1, ...over }) as TranscriptItem

describe('itemSearchText', () => {
  it('labels_user_and_agent_prose_by_kind', () => {
    expect(itemSearchText(items[1]!, hide)).toEqual({ kind: 'user', text: 'hello' })
    expect(itemSearchText(items[2]!, hide)).toEqual({ kind: 'agent', text: 'done' })
    expect(itemSearchText({ kind: 'user', id: 'u3', text: '', at: 3 }, hide)).toBeNull()
  })

  it('searches_thinking_only_when_it_is_shown', () => {
    const thinking = { kind: 'thinking', id: 'k1', text: 'weighing the options', streaming: false } as TranscriptItem
    expect(itemSearchText(thinking, show)).toEqual({ kind: 'agent', text: 'weighing the options' })
    expect(itemSearchText(thinking, hide)).toBeNull()
  })

  it('finds_a_tool_target_intent_and_inline_output', () => {
    const found = itemSearchText(tool({ tool: 'grep', target: 'needle', intent: 'Look for the needle across the whole repository now', output: 'three matches' }), hide)
    expect(found?.kind).toBe('tool')
    expect(found?.text).toContain('needle')
    expect(found?.text).toContain('Look for the needle across the whole repository now')
    expect(found?.text).toContain('three matches')
  })

  it('finds_every_line_of_multi_line_and_bash_output_because_the_expanded_row_shows_it', () => {
    expect(itemSearchText(tool({ output: 'first\nsecond' }), hide)?.text).toContain('second')
    const bash = itemSearchText(tool({ tool: 'bash', target: 'pnpm build', output: 'compiling\n  warning: zebrafish\ndone' }), hide)
    expect(bash?.text).toContain('  warning: zebrafish')
  })

  it('stops_at_the_line_the_expanded_row_caps_its_output', () => {
    const output = Array.from({ length: 205 }, (_, index) => `line-${index + 1}`).join('\n')
    const text = itemSearchText(tool({ tool: 'bash', output }), hide)?.text ?? ''
    expect(text).toContain('line-200')
    expect(text).not.toContain('line-201')
  })

  it('does_not_repeat_a_failure_line_the_collapsed_row_already_shows', () => {
    const text = itemSearchText(tool({ tool: 'grep', status: 'error', output: 'bad pattern' }), hide)?.text ?? ''
    expect(text.split('bad pattern')).toHaveLength(2)
  })

  it('finds_the_failure_line_of_a_failed_tool', () => {
    const found = itemSearchText(tool({ tool: 'bash', target: 'pnpm test', status: 'error', output: 'building\nTests exploded' }), hide)
    expect(found?.text).toContain('pnpm test')
    expect(found?.text).toContain('Tests exploded')
  })

  it('finds_ask_questions_options_answers_as_kind_ask', () => {
    const ask = tool({
      tool: 'ask',
      target: '',
      args: { questions: [{ id: 'q1', question: 'Which database?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] },
      details: { results: [{ id: 'q1', selectedOptions: ['Postgres'], customInput: '' }] }
    })
    const found = itemSearchText(ask, hide)
    expect(found?.kind).toBe('ask')
    expect(found?.text).toContain('Which database?')
    expect(found?.text).toContain('Postgres')
  })

  it('maps_notice_turn_error_and_advisory_to_notice_and_leaves_request_cards_out', () => {
    const cases: TranscriptItem[] = [
      { kind: 'notice', id: 'n1', level: 'info', text: 'Context compacted' },
      { kind: 'turn-error', id: 'e1', text: 'Rate limited' },
      { kind: 'advisory', id: 'v1', severity: 'concern', text: 'Risky change', guidance: 'Add a test' } as TranscriptItem
    ]
    expect(cases.map((item) => itemSearchText(item, hide)?.kind)).toEqual(['notice', 'notice', 'notice'])
    expect(itemSearchText(cases[2]!, hide)?.text).toContain('Add a test')
    expect(itemSearchText(cases[0]!, hide)?.text).toBe('Context compacted')
    expect(itemSearchText({ kind: 'request', id: 'r1', requestId: 'q' } as TranscriptItem, hide)).toBeNull()
  })

  it('finds_a_skill_prompt_body_and_an_agent_message_between_agents', () => {
    const skill = { kind: 'skill-prompt', id: 's1', name: 'diagnose', args: 'flaky', text: 'Reproduce first' } as TranscriptItem
    expect(itemSearchText(skill, hide)?.text).toContain('Reproduce first')
    expect(itemSearchText(skill, hide)?.text).toContain('diagnose')
    const message = { kind: 'agent-message', id: 'm1', from: 'Scout', to: 'main', text: 'found the bug', at: 1 } as TranscriptItem
    expect(itemSearchText(message, hide)).toMatchObject({ kind: 'agent' })
    expect(itemSearchText(message, hide)?.text).toContain('found the bug')
  })

  it('keeps_the_checklist_complete_phrase_for_a_checklist_user_turn', () => {
    expect(itemSearchText(items[0]!, hide)?.text).toBe('Asked the agent to complete this step')
  })

  it('returns_null_for_a_subagent_item_the_card_owns', () => {
    expect(itemSearchText({ kind: 'subagent', id: 'x', toolCallId: 'c', specIndex: 0, name: 'n', task: 't', status: 'done', startedAt: 1 } as TranscriptItem, hide)).toBeNull()
  })
})
