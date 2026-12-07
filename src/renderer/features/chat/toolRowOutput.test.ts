import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '../../../shared/model'
import { expandedOutput, findOutputText, OUTPUT_LINE_CAP, OUTPUT_LINE_MAX_CHARS, outputMode } from './toolRowOutput'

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

  it('shows_nothing_for_a_write_or_empty_output', () => {
    expect(expandedOutput(tool({ output: 'x\ny', write: { path: 'a', content: 'x' } }))).toBeUndefined()
    expect(expandedOutput(tool({ tool: 'bash', output: ' \n ' }))).toBeUndefined()
  })

  it('keeps_an_edits_short_done_result_line_but_not_a_longer_output_the_diff_already_covers', () => {
    const edit = { path: 'a', oldText: 'x', newText: 'y' }
    expect(expandedOutput(tool({ output: 'Edited a.ts', edit }))).toEqual({ mode: 'line', text: 'Edited a.ts' })
    expect(expandedOutput(tool({ output: 'x\ny', edit }))).toBeUndefined()
  })

  it('hands_the_code_block_the_whole_output_so_its_show_all_threshold_is_reachable', () => {
    const output = Array.from({ length: OUTPUT_LINE_CAP + 100 }, (_, index) => `l${index}`).join('\n')
    const text = expandedOutput(tool({ tool: 'bash', output }))?.text
    expect(text?.split('\n')).toHaveLength(OUTPUT_LINE_CAP + 100)
    expect(text?.endsWith(`l${OUTPUT_LINE_CAP + 99}`)).toBe(true)
  })

  it('strips_ansi_from_the_whole_output_including_past_the_line_cap', () => {
    const output = `${'x\n'.repeat(OUTPUT_LINE_CAP + 2)}\x1b[31mlate\x1b[0m`
    expect(expandedOutput(tool({ tool: 'bash', output }))?.text.endsWith('\nlate')).toBe(true)
  })
})

describe('findOutputText', () => {
  it('indexes_only_the_first_line_cap_lines_a_block_shows_before_show_all', () => {
    const output = Array.from({ length: OUTPUT_LINE_CAP + 100 }, (_, index) => `l${index}`).join('\n')
    const lines = findOutputText(tool({ tool: 'bash', output }))?.split('\n')
    expect(lines).toHaveLength(OUTPUT_LINE_CAP)
    expect(lines?.[OUTPUT_LINE_CAP - 1]).toBe(`l${OUTPUT_LINE_CAP - 1}`)
  })

  it('counts_crlf_and_lone_cr_breaks_toward_the_line_cap', () => {
    const output = Array.from({ length: OUTPUT_LINE_CAP + 5 }, (_, index) => `l${index}`).join('\r\n')
    expect(findOutputText(tool({ tool: 'bash', output }))?.split('\n')).toHaveLength(OUTPUT_LINE_CAP)
    expect(findOutputText(tool({ tool: 'bash', output: 'a\rb' }))).toBe('a\nb')
  })

  it('cuts_a_huge_single_line_and_never_returns_text_past_the_cap', () => {
    const text = findOutputText(tool({ tool: 'bash', output: `${'x'.repeat(OUTPUT_LINE_MAX_CHARS * 50)}\nnext` }))
    expect(text?.split('\n')[0]).toHaveLength(OUTPUT_LINE_MAX_CHARS)
    expect(text?.endsWith('next')).toBe(true)
  })

  it('indexes_a_short_result_line_but_not_a_failure_line_the_collapsed_row_shows', () => {
    expect(findOutputText(tool({ output: 'three matches' }))).toBe('three matches')
    expect(findOutputText(tool({ status: 'error', output: 'bad' }))).toBeUndefined()
    expect(findOutputText(tool({ output: 'x\ny', write: { path: 'a', content: 'x' } }))).toBeUndefined()
  })
})

describe('outputMode', () => {
  it('reports_how_the_row_shows_its_output', () => {
    expect(outputMode(tool({ output: 'ok' }))).toBe('line')
    expect(outputMode(tool({ output: 'a\nb' }))).toBe('block')
    expect(outputMode(tool({ status: 'error', output: 'bad' }))).toBe('detail')
    expect(outputMode(tool({ tool: 'bash', output: ' ' }))).toBeUndefined()
  })
})
