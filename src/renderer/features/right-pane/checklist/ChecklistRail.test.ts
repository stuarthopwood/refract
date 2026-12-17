// The repo has no jsdom, so the rail renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChecklistRail } from './ChecklistRail'

const span = (text: string) => createElement('span', { key: text }, text)
const render = (metadata: readonly (string | boolean | null)[] | undefined, actions = 'ACTIONS'): string =>
  renderToStaticMarkup(createElement(ChecklistRail, { metadata: metadata?.map((entry) => (typeof entry === 'string' ? span(entry) : entry)), children: span(actions) }))
const separators = (html: string): number => html.match(/data-slot="checklist-rail-separator"/g)?.length ?? 0

describe('ChecklistRail', () => {
  it('joins_the_entries_with_dots_in_order_and_puts_the_actions_after_them', () => {
    // Mutation: reorder, or put a dot before the first entry or after the last.
    const html = render(['time', 'bell', 'deps'])
    expect(separators(html)).toBe(2)
    expect(html.indexOf('>time<')).toBeLessThan(html.indexOf('>bell<'))
    expect(html.indexOf('>bell<')).toBeLessThan(html.indexOf('>deps<'))
    expect(html.indexOf('>deps<')).toBeLessThan(html.indexOf('>ACTIONS<'))
    expect(html).toContain('data-testid="checklist-rail"')
    expect(html).toContain('tabular-nums')
  })

  it('skips_falsy_entries_together_with_their_separators', () => {
    expect(separators(render(['time', false, null, 'value']))).toBe(1)
    expect(separators(render([false, 'only', null]))).toBe(0)
  })

  it('an_empty_rail_shows_only_the_actions', () => {
    for (const metadata of [undefined, [], [false, null]]) {
      const html = render(metadata)
      expect(html).not.toContain('checklist-rail-metadata')
      expect(html).toContain('>ACTIONS<')
    }
  })

  it('the_separator_is_hidden_from_assistive_tech', () => {
    expect(render(['a', 'b'])).toMatch(/<span aria-hidden="true" data-slot="checklist-rail-separator">·<\/span>/)
  })
})

const classesOf = (html: string, slot: string): string[] => {
  const tag = new RegExp(`<[^>]*data-slot="${slot}"[^>]*>`).exec(html)?.[0] ?? ''
  expect(tag).not.toBe('')
  return (/class="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/)
}
// Each entry's nowrap unit; entries here are spans, so the first closing div ends a unit.
const units = (html: string): string[] => [...html.matchAll(/<div class="[^"]*whitespace-nowrap[^"]*">(.*?)<\/div>/g)].map((match) => match[1] ?? '')

describe('ChecklistRail narrow widths', () => {
  it('the_rail_wraps_so_the_actions_drop_to_their_own_line_instead_of_covering_the_metadata', () => {
    // Mutation: drop flex-wrap and the nowrap time chip is squeezed under the actions.
    expect(classesOf(render(['time', 'deps']), 'checklist-rail')).toContain('flex-wrap')
  })

  it('the_tools_keep_their_size_and_sit_left_aligned_on_whichever_line_they_land', () => {
    // Mutation: drop shrink-0 and the tools are squeezed; right-align them and a wrapped line drifts away from the metadata.
    const classes = classesOf(render(['time']), 'checklist-rail-actions')
    expect(classes).toContain('shrink-0')
    expect(classes).toContain('justify-start')
    expect(classes).not.toContain('justify-end')
  })

  it('the_tools_wrap_inside_the_rail_when_they_are_wider_than_the_pane', () => {
    // Mutation: drop flex-wrap or max-w-full and Schedule + deps + Needs a value + Run now scroll sideways at 240px.
    const classes = classesOf(render(['time']), 'checklist-rail-actions')
    expect(classes).toEqual(expect.arrayContaining(['flex-wrap', 'max-w-full']))
  })

  it('the_trailing_run_action_sits_alone_in_its_own_right_aligned_slot_after_the_tools', () => {
    // Mutation: put the run action inside the tools cluster, or drop ms-auto so it hugs the left edge.
    const html = renderToStaticMarkup(createElement(ChecklistRail, { metadata: [span('time')], trailing: span('RUN'), children: span('TOOLS') }))
    const classes = classesOf(html, 'checklist-rail-run')
    expect(classes.some((name) => name === 'ml-auto' || name === 'ms-auto')).toBe(true)
    expect(classes).toContain('shrink-0')
    expect(html.indexOf('>TOOLS<')).toBeLessThan(html.indexOf('>RUN<'))
    expect(/data-slot="checklist-rail-actions"[^>]*>(.*?)<div[^>]*data-slot="checklist-rail-run"/s.exec(html)?.[1]).not.toContain('>RUN<')
    expect(/data-slot="checklist-rail-run"[^>]*>(.*)$/s.exec(html)?.[1]).not.toContain('>TOOLS<')
  })

  it('without_a_run_action_there_is_no_empty_right_slot', () => {
    expect(render(['time'])).not.toContain('checklist-rail-run')
  })

  it('the_metadata_cannot_shrink_below_its_widest_unbreakable_entry', () => {
    // Mutation: min-w-0 lets the metadata shrink under that entry, so it never forces the actions to wrap.
    const classes = classesOf(render(['time', 'deps']), 'checklist-rail-metadata')
    expect(classes).not.toContain('min-w-0')
    expect(classes.some((name) => /^min-w-(fit|min|\[(fit|min)-content\])$/.test(name))).toBe(true)
  })

  it('the_metadata_takes_only_the_width_it_needs_so_the_tools_follow_it_at_a_stable_left_position', () => {
    // Mutation: flex-1 on the metadata pushes the tools to the far side of a row that has metadata but not of one without.
    const html = render(['time', 'deps'])
    const classes = classesOf(html, 'checklist-rail-metadata')
    expect(classes).not.toContain('flex-1')
    expect(classes).toContain('flex-initial')
    expect(html.indexOf('checklist-rail-metadata')).toBeLessThan(html.indexOf('checklist-rail-actions'))
    expect(classesOf(html, 'checklist-rail')).toEqual(expect.arrayContaining(['justify-start', 'gap-y-1']))
  })

  it('no_separator_precedes_the_first_entry_so_a_wrapped_line_never_ends_or_starts_with_a_lone_dot', () => {
    // Mutation: a trailing separator leaves a dot at the end of a wrapped line.
    const [first] = units(render(['time', 'bell', 'deps']))
    expect(first).toBeDefined()
    expect(first).not.toContain('checklist-rail-separator')
    expect(first).toContain('>time<')
  })

  it('each_later_entry_carries_its_own_separator_before_it_inside_the_same_nowrap_unit', () => {
    const entries = units(render(['time', 'bell', 'deps']))
    expect(entries).toHaveLength(3)
    for (const [index, name] of ['bell', 'deps'].entries()) {
      const unit = entries[index + 1] ?? ''
      expect(unit).toContain('data-slot="checklist-rail-separator"')
      expect(unit.indexOf('checklist-rail-separator')).toBeLessThan(unit.indexOf(`>${name}<`))
    }
  })
})
