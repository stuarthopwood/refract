import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { StepCard, segmentRows, type StepCardRow } from './StepCard'
import { GROUP_HEADING_CLASS } from './groupHeadingClass'


const row = (id: string, extra: Partial<StepCardRow> = {}): StepCardRow => ({ id, text: `Task ${id}`, state: 'open', waitsOn: [], isNext: false, ...extra })
const render = (rows: StepCardRow[], props: Record<string, unknown> = {}): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(StepCard, { heading: 'Ship', rows, groups: [], onOpen: vi.fn(), ...props })))

describe('StepCard', () => {
  it('shows_the_heading_and_names_the_list_after_it', () => {
    const html = render([row('i1')])
    expect(html).toMatch(/<h4 class="[^"]*">Ship<\/h4>/)
    expect(html).toContain('<ol aria-label="Ship"')
  })

  it('has_no_heading_when_the_checklist_has_no_groups', () => {
    const html = render([row('i1')], { heading: null })
    expect(html).not.toContain('<h4')
    expect(html).toContain('<ol aria-label="Steps"')
  })

  it('shows_the_id_the_title_and_the_state_in_words', () => {
    const html = render([row('i1', { state: 'complete' })])
    expect(html).toContain('#i1')
    expect(html).toContain('Task i1')
    expect(html).toContain('Complete')
  })

  it('wraps_a_long_title_in_full_as_the_list_does_instead_of_cutting_it', () => {
    const html = render([row('i1', { text: 'A title far too long to fit on one line of a narrow panel' })])
    expect(html).toContain('A title far too long to fit on one line of a narrow panel')
    expect(html).toMatch(/class="[^"]*\bwhitespace-pre-wrap\b[^"]*\bbreak-words\b/)
    expect(html).not.toContain('truncate')
  })

  it('is_a_heading_and_divider_rows_not_a_box', () => {
    const html = render([row('i1'), row('i2')])
    expect(html).not.toContain('data-slot="card"')
    expect(html).not.toMatch(/\b(bg-card|ring-1|ring-2)\b/)
    expect(html).toContain(`<h4 class="${GROUP_HEADING_CLASS}">Ship</h4>`)
    expect(html.match(/border-b border-divider/g)).toHaveLength(2)
  })

  it('pads_every_row_so_a_bracketed_row_lines_up_with_the_parallel_label', () => {
    const html = render([row('i1'), row('i2'), row('i3')], { groups: [{ ids: ['i1', 'i2'] }] })
    expect(html.match(/<li class="[^"]*\bpx-2\b[^"]*" data-state/g)).toHaveLength(3)
  })

  it('mutes_the_text_of_a_complete_step_like_the_list', () => {
    expect(render([row('i1', { state: 'complete' })])).toMatch(/<span class="min-w-0 flex-1[^"]*text-muted-foreground">Task i1/)
    expect(render([row('i1')])).not.toMatch(/<span class="min-w-0 flex-1[^"]*text-muted-foreground">Task i1/)
  })

  it('says_what_a_step_waits_on_in_the_short_form_with_complete_in_words', () => {
    const html = render([row('i3', { waitsOn: [{ id: 'i1', title: 'Build', complete: true }, { id: 'i2', title: 'Test', complete: false }] })])
    expect(html).toContain('aria-label="Go to #i1 Build, complete"')
    expect(html).toContain('aria-label="Go to #i2 Test"')
    expect(html).toContain('Waits on')
  })

  it('adds_no_waits_on_line_to_a_step_that_waits_on_nothing', () => {
    expect(render([row('i1')])).not.toContain('Waits on')
  })

  it('marks_only_the_next_step_with_a_word', () => {
    const html = render([row('i1'), row('i2', { isNext: true })])
    expect(html.match(/>Next</g)).toHaveLength(1)
  })

  it('adds_no_tab_stop_except_the_id_buttons', () => {
    const html = render([row('i1'), row('i2', { waitsOn: [{ id: 'i1', title: 'Task i1', complete: false }] })])
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).not.toContain('tabindex')
  })

  it('brackets_a_parallel_pair_with_one_group_named_by_its_ids', () => {
    const html = render([row('i1'), row('i2'), row('i3')], { groups: [{ ids: ['i1', 'i2'] }] })
    expect(html.match(/role="group"/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Can run in parallel: #i1, #i2"')
  })

  it('never_draws_the_card_wider_than_its_parent', () => {
    expect(render([row('i1')])).toMatch(/data-slot="step-card" class="w-full min-w-0"/)
  })
})

describe('segmentRows', () => {
  const rows = [row('i1'), row('i2'), row('i3'), row('i4')]

  it('keeps_rows_in_order_and_gathers_a_group_into_one_segment', () => {
    const segments = segmentRows(rows, [{ ids: ['i2', 'i3'] }])
    expect(segments.map((segment) => (segment.kind === 'row' ? segment.row.id : segment.ids.join('+')))).toEqual(['i1', 'i2+i3', 'i4'])
  })

  it('leaves_a_group_out_when_its_rows_are_not_next_to_each_other_here', () => {
    const segments = segmentRows(rows, [{ ids: ['i1', 'i3'] }])
    expect(segments.every((segment) => segment.kind === 'row')).toBe(true)
  })

  it('has_no_segments_without_rows', () => {
    expect(segmentRows([], [{ ids: ['i1', 'i2'] }])).toEqual([])
  })
})
