import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '../../../shared/model'
import { buildMessageIndex } from './messageIndex'

const ENVELOPE = 'The developer asks you to do this step yourself.\n> Run the migration'

const items: TranscriptItem[] = [
  { kind: 'user', id: 'u1', text: ENVELOPE, at: 1, source: { kind: 'checklist-item', checklistId: 'p1', itemId: 'i1', action: 'complete' } },
  { kind: 'user', id: 'u2', text: 'Is this safe?', at: 2, source: { kind: 'checklist-item', checklistId: 'p1', itemId: 'i1', action: 'ask' } }
]

describe('buildMessageIndex checklist turns', () => {
  it('outline_reads_the_complete_phrase_not_the_quoted_envelope', () => {
    const [complete] = buildMessageIndex(items)
    expect(complete!.firstLine).toBe('Asked the agent to complete this step')
    expect(complete!.length).toBe('Asked the agent to complete this step'.length)
  })

  it('outline_keeps_the_words_of_an_ask_turn', () => {
    expect(buildMessageIndex(items)[1]!.firstLine).toBe('Is this safe?')
  })

  it('outline_names_the_trigger_of_a_run_now_turn', () => {
    const runNow: TranscriptItem = { kind: 'user', id: 'u3', text: ENVELOPE, at: 3, source: { kind: 'checklist-item', checklistId: 'p1', itemId: 'i1', action: 'complete', trigger: 'runNow' } }
    expect(buildMessageIndex([runNow])[0]!.firstLine).toBe('Run now: asked the agent to complete this step')
  })
})

describe('buildMessageIndex message-only navigation', () => {
  it('keeps_tool_and_notice_rows_out_of_message_stepping_though_Find_reads_them', () => {
    const mixed = [
      { kind: 'user', id: 'u1', text: 'go', at: 1 },
      { kind: 'tool', id: 't1', toolCallId: 'c1', tool: 'bash', target: 'pnpm test', status: 'done', output: 'ok' },
      { kind: 'notice', id: 'n1', level: 'info', text: 'Context compacted' },
      { kind: 'assistant-text', id: 'a1', text: 'done' }
    ] as TranscriptItem[]
    expect(buildMessageIndex(mixed).map((message) => [message.id, message.kind])).toEqual([['u1', 'user'], ['a1', 'agent']])
  })
})
