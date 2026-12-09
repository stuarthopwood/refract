import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '../../../../shared/model'
import { agentDisplayName } from '../../chat/agentMessageDirection'
import { ASKED_USER_TITLE } from '../../chat/askedUserLine'
import { toolRowLabel } from '../../chat/toolDisplay'
import { itemSearchText } from './sourceText'

const items: TranscriptItem[] = [
  { kind: 'user', id: 'u1', text: 'The developer asks you to do this step yourself.\n> Run the migration', at: 1, source: { kind: 'checklist-item', checklistId: 'p1', itemId: 'i1', action: 'complete' } },
  { kind: 'user', id: 'u2', text: 'hello', at: 2 },
  { kind: 'assistant-text', id: 'a1', text: 'done' } as TranscriptItem
]

describe('itemSearchText user and agent prose', () => {
  it('find_searches_the_complete_phrase_not_the_quoted_envelope', () => {
    const text = itemSearchText(items[0]!, { showThinking: false })?.text
    expect(text).toBe('Asked the agent to complete this step')
    expect(text).not.toContain('Run the migration')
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

  it('leaves_the_one_line_failure_under_the_header_out_of_the_index_because_the_row_walk_skips_it', () => {
    const text = itemSearchText(tool({ tool: 'grep', status: 'error', output: 'bad pattern' }), hide)?.text ?? ''
    expect(text).not.toContain('bad pattern')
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

  it('indexes_only_the_name_and_args_of_a_skill_prompt_because_its_body_stays_out_of_the_row_walk', () => {
    const skill = { kind: 'skill-prompt', id: 's1', name: 'diagnose', args: 'flaky', text: 'Reproduce first' } as TranscriptItem
    expect(itemSearchText(skill, hide)).toEqual({ kind: 'tool', text: 'diagnose\nflaky' })
  })

  it('prefixes_an_agent_message_with_who_spoke_to_whom', () => {
    const message = { kind: 'agent-message', id: 'm1', from: 'Scout', to: 'main', text: 'found the bug', at: 1 } as TranscriptItem
    expect(itemSearchText(message, hide)).toEqual({ kind: 'agent', text: `${agentDisplayName('Scout')} to ${agentDisplayName('main')}\nfound the bug` })
  })

  it('lists_a_done_write_as_label_target_then_the_wrote_sentence', () => {
    const write = tool({ tool: 'write', target: 'src/new.ts', write: { path: 'src/new.ts', content: 'a\nb\n' } })
    expect(itemSearchText(write, hide)).toEqual({ kind: 'tool', text: `${toolRowLabel('write', 'src/new.ts', undefined, 'done')}\nsrc/new.ts\nWrote 2 lines to src/new.ts` })
  })

  it('lists_a_skill_read_by_its_label_then_the_skill_name_and_no_target', () => {
    const skill = tool({ tool: 'read', target: 'skill://diagnose', skill: { name: 'diagnose' } })
    expect(itemSearchText(skill, hide)).toEqual({ kind: 'tool', text: `${toolRowLabel('read', 'skill://diagnose', undefined, 'done')}\ndiagnose` })
  })

  it('lists_the_intent_label_once_then_the_target_then_output_in_row_order', () => {
    const intent = 'Look for the needle across the whole repository now'
    const call = tool({ tool: 'grep', target: 'needle', intent, output: 'three matches' })
    expect(itemSearchText(call, hide)?.text).toBe(`${intent}\n"needle"\nthree matches`)
  })

  it('lists_an_answered_ask_with_its_note_after_the_option', () => {
    const ask = tool({
      tool: 'ask',
      target: '',
      args: { questions: [{ id: 'q1', question: 'Which database?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] },
      details: { results: [{ id: 'q1', selectedOptions: ['Postgres'], customInput: '', notes: [{ option: 'Postgres', text: 'use v16' }] }] }
    })
    expect(itemSearchText(ask, hide)).toEqual({ kind: 'ask', text: `${ASKED_USER_TITLE}\nWhich database?\nPostgres use v16` })
  })

  it('lists_an_unanswered_ask_with_its_question_and_no_answer_line', () => {
    const ask = tool({
      tool: 'ask',
      target: '',
      args: { questions: [{ id: 'q1', question: 'Which database?', options: [{ label: 'Postgres' }] }] },
      details: { results: [] }
    })
    expect(itemSearchText(ask, hide)).toEqual({ kind: 'ask', text: `${ASKED_USER_TITLE}\nWhich database?` })
  })

  it('keeps_the_checklist_complete_phrase_for_a_checklist_user_turn', () => {
    expect(itemSearchText(items[0]!, hide)?.text).toBe('Asked the agent to complete this step')
  })

  it('returns_null_for_a_subagent_item_the_card_owns', () => {
    expect(itemSearchText({ kind: 'subagent', id: 'x', toolCallId: 'c', specIndex: 0, name: 'n', task: 't', status: 'done', startedAt: 1 } as TranscriptItem, hide)).toBeNull()
  })

  it('find_searches_the_trigger_label_of_a_scheduled_turn', () => {
    const scheduled: TranscriptItem = { ...(items[0] as TranscriptItem & { kind: 'user' }), id: 'u3', source: { kind: 'checklist-item', checklistId: 'p1', itemId: 'i1', action: 'complete', trigger: 'scheduled' } }
    expect(sourceTextById([scheduled]).get('u3')).toBe('Scheduled: asked the agent to complete this step')
  })
})
