import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { StepCard, segmentRows, type StepCardRow } from './StepCard'
import type * as TruncatedTextModule from './TruncatedText'

// Server rendering never opens a tooltip, so the text each cut line would show is recorded as the line renders.
const tooltips = vi.hoisted(() => [] as string[])
vi.mock('./TruncatedText', async (importOriginal) => {
  const actual = await importOriginal<typeof TruncatedTextModule>()
  return {
    ...actual,
    TruncatedText: (props: ComponentProps<typeof TruncatedTextModule.TruncatedText>) => {
      tooltips.push(props.tooltip)
      return createElement(actual.TruncatedText, props)
    }
  }
})

const row = (id: string, extra: Partial<StepCardRow> = {}): StepCardRow => ({ id, text: `Task ${id}`, state: 'open', waitsOn: [], isNext: false, ...extra })
const render = (rows: StepCardRow[], props: Record<string, unknown> = {}): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(StepCard, { heading: 'Ship', rows, groups: [], onOpen: vi.fn(), ...props })))

describe('StepCard', () => {
  it('shows_the_heading_and_names_the_list_after_it', () => {
    const html = render([row('i1')])
    expect(html).toContain('<h4>Ship</h4>')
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

  it('keeps_a_long_title_whole_in_the_page_and_cuts_it_only_visually', () => {
    const html = render([row('i1', { text: 'A title far too long to fit on one line of a narrow panel' })])
    expect(html).toContain('A title far too long to fit on one line of a narrow panel')
    expect(html).toMatch(/class="[^"]*\btruncate\b/)
  })

  it('gives_each_step_line_a_tooltip_of_its_whole_text_for_when_it_is_cut', () => {
    tooltips.length = 0
    render([row('i1', { text: 'A title far too long to fit on one line of a narrow panel' }), row('i2')])
    expect(tooltips).toEqual(['A title far too long to fit on one line of a narrow panel', 'Task i2'])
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
    expect(render([row('i1')])).toMatch(/data-slot="card"[^>]*class="[^"]*\bw-full\b[^"]*\bmin-w-0\b/)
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
