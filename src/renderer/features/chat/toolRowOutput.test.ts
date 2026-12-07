import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '../../../shared/model'
import { expandedOutput, OUTPUT_LINE_CAP } from './toolRowOutput'

const tool = (over: Record<string, unknown>) =>
  ({ kind: 'tool', id: 't1', toolCallId: 'c1', tool: 'read', target: 'a.ts', status: 'done', startedAt: 1, ...over }) as Extract<TranscriptItem, { kind: 'tool' }>

describe('expandedOutput', () => {
  it('shows_a_short_one_line_result_as_a_line_and_a_longer_one_as_a_block', () => {
    expect(expandedOutput(tool({ output: 'three matches' }))).toEqual({ mode: 'line', text: 'three matches' })
    expect(expandedOutput(tool({ output: 'one\ntwo' }))).toEqual({ mode: 'block', text: 'one\ntwo' })
  })

  it('always_shows_bash_output_as_a_block_and_keeps_its_indentation', () => {
    expect(expandedOutput(tool({ tool: 'bash', output: 'ok' }))).toEqual({ mode: 'block', text: 'ok' })
    expect(expandedOutput(tool({ tool: 'bash', output: '\x1b[31mfail\x1b[0m\n  at x' }))?.text).toBe('fail\n  at x')
  })

  it('leaves_a_single_failure_line_to_the_collapsed_row_and_shows_a_longer_failure', () => {
    expect(expandedOutput(tool({ status: 'error', output: 'bad' }))?.mode).toBe('detail')
    expect(expandedOutput(tool({ status: 'error', output: 'bad\nworse' }))?.mode).toBe('block')
  })

  it('shows_nothing_for_a_write_an_edit_or_empty_output', () => {
    expect(expandedOutput(tool({ output: 'x\ny', write: { path: 'a', content: 'x' } }))).toBeUndefined()
    expect(expandedOutput(tool({ output: 'x\ny', edit: { path: 'a', oldText: 'x', newText: 'y' } }))).toBeUndefined()
    expect(expandedOutput(tool({ tool: 'bash', output: ' \n ' }))).toBeUndefined()
  })

  it('caps_a_block_at_the_line_cap', () => {
    const output = Array.from({ length: OUTPUT_LINE_CAP + 5 }, (_, index) => `l${index}`).join('\n')
    expect(expandedOutput(tool({ tool: 'bash', output }))?.text.split('\n')).toHaveLength(OUTPUT_LINE_CAP)
  })
})
