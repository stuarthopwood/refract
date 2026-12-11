// The repo has no jsdom: groups render to a string and the markup is asserted on. Radix owns arrow, Home/End
// and wrap-around focus movement, which needs a live DOM, so the select-on-focus wiring is in the interaction test.
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { nextSegmentedValue, ToggleGroup, ToggleGroupItem } from './toggle-group'

// Markup captured from this file's version before the segmented variant existed (origin/main).
const LEGACY_DEFAULT = "<div dir=\"ltr\" role=\"radiogroup\" data-slot=\"toggle-group\" data-spacing=\"1\" data-orientation=\"horizontal\" style=\"outline:none;--gap:1\" class=\"group/toggle-group flex w-fit flex-row items-center gap-[--spacing(var(--gap))] rounded-lg data-[size=sm]:rounded-md data-vertical:flex-col data-vertical:items-stretch\" aria-label=\"x\" tabindex=\"-1\"><button type=\"button\" data-state=\"on\" role=\"radio\" aria-checked=\"true\" data-slot=\"toggle-group-item\" data-variant=\"default\" data-size=\"default\" data-spacing=\"1\" class=\"group/toggle inline-flex items-center justify-center gap-1 text-sm font-medium whitespace-nowrap focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-invalid-ring dark:aria-invalid:ring-invalid-ring [&amp;_svg]:pointer-events-none [&amp;_svg]:shrink-0 [&amp;_svg:not([class*=&#x27;size-&#x27;])]:size-4 h-8 min-w-8 px-2 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 relative shrink-0 rounded-none border border-transparent bg-transparent text-muted-foreground shadow-none transition-colors hover:bg-transparent hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-foreground aria-pressed:hover:bg-transparent aria-checked:bg-transparent aria-checked:text-foreground aria-checked:hover:bg-transparent data-[state=on]:bg-transparent data-[state=on]:text-foreground data-[state=on]:hover:bg-transparent data-[state=on]:after:absolute data-[state=on]:after:inset-x-2 data-[state=on]:after:bottom-0 data-[state=on]:after:h-0.5 data-[state=on]:after:rounded-sm data-[state=on]:after:bg-accent-text forced-colors:data-[state=on]:border-[Highlight] forced-colors:data-[state=on]:after:hidden\" tabindex=\"-1\" data-radix-collection-item=\"\">A</button><button type=\"button\" data-state=\"off\" data-disabled=\"\" role=\"radio\" aria-checked=\"false\" data-slot=\"toggle-group-item\" data-variant=\"default\" data-size=\"default\" data-spacing=\"1\" class=\"group/toggle inline-flex items-center justify-center gap-1 text-sm font-medium whitespace-nowrap focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-invalid-ring dark:aria-invalid:ring-invalid-ring [&amp;_svg]:pointer-events-none [&amp;_svg]:shrink-0 [&amp;_svg:not([class*=&#x27;size-&#x27;])]:size-4 h-8 min-w-8 px-2 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 relative shrink-0 rounded-none border border-transparent bg-transparent text-muted-foreground shadow-none transition-colors hover:bg-transparent hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-foreground aria-pressed:hover:bg-transparent aria-checked:bg-transparent aria-checked:text-foreground aria-checked:hover:bg-transparent data-[state=on]:bg-transparent data-[state=on]:text-foreground data-[state=on]:hover:bg-transparent data-[state=on]:after:absolute data-[state=on]:after:inset-x-2 data-[state=on]:after:bottom-0 data-[state=on]:after:h-0.5 data-[state=on]:after:rounded-sm data-[state=on]:after:bg-accent-text forced-colors:data-[state=on]:border-[Highlight] forced-colors:data-[state=on]:after:hidden\" disabled=\"\" tabindex=\"-1\" data-radix-collection-item=\"\">B</button></div>"
const LEGACY_OUTLINE_MULTIPLE = "<div dir=\"ltr\" role=\"toolbar\" data-slot=\"toggle-group\" data-variant=\"outline\" data-size=\"sm\" data-spacing=\"0\" data-orientation=\"horizontal\" style=\"outline:none;--gap:0\" class=\"group/toggle-group flex flex-row items-center gap-[--spacing(var(--gap))] rounded-lg data-[size=sm]:rounded-md data-vertical:flex-col data-vertical:items-stretch w-full\" tabindex=\"-1\"><button type=\"button\" aria-pressed=\"false\" data-state=\"off\" data-slot=\"toggle-group-item\" data-variant=\"outline\" data-size=\"sm\" data-spacing=\"0\" class=\"group/toggle inline-flex items-center justify-center gap-1 font-medium whitespace-nowrap focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-invalid-ring dark:aria-invalid:ring-invalid-ring [&amp;_svg]:pointer-events-none [&amp;_svg]:shrink-0 min-h-6 min-w-6 px-2 text-compact has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&amp;_svg:not([class*=&#x27;size-&#x27;])]:size-4 relative shrink-0 rounded-none border border-transparent bg-transparent text-muted-foreground shadow-none transition-colors hover:bg-transparent hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-foreground aria-pressed:hover:bg-transparent aria-checked:bg-transparent aria-checked:text-foreground aria-checked:hover:bg-transparent data-[state=on]:bg-transparent data-[state=on]:text-foreground data-[state=on]:hover:bg-transparent data-[state=on]:after:absolute data-[state=on]:after:inset-x-2 data-[state=on]:after:bottom-0 data-[state=on]:after:h-0.5 data-[state=on]:after:rounded-sm data-[state=on]:after:bg-accent-text forced-colors:data-[state=on]:border-[Highlight] forced-colors:data-[state=on]:after:hidden\" tabindex=\"-1\" data-radix-collection-item=\"\">A</button><button type=\"button\" aria-pressed=\"true\" data-state=\"on\" data-disabled=\"\" data-slot=\"toggle-group-item\" data-variant=\"outline\" data-size=\"sm\" data-spacing=\"0\" class=\"group/toggle inline-flex items-center justify-center gap-1 font-medium whitespace-nowrap focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-invalid-ring dark:aria-invalid:ring-invalid-ring [&amp;_svg]:pointer-events-none [&amp;_svg]:shrink-0 min-h-6 min-w-6 px-2 text-compact has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&amp;_svg:not([class*=&#x27;size-&#x27;])]:size-4 relative shrink-0 rounded-none border border-transparent bg-transparent text-muted-foreground shadow-none transition-colors hover:bg-transparent hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-foreground aria-pressed:hover:bg-transparent aria-checked:bg-transparent aria-checked:text-foreground aria-checked:hover:bg-transparent data-[state=on]:bg-transparent data-[state=on]:text-foreground data-[state=on]:hover:bg-transparent data-[state=on]:after:absolute data-[state=on]:after:inset-x-2 data-[state=on]:after:bottom-0 data-[state=on]:after:h-0.5 data-[state=on]:after:rounded-sm data-[state=on]:after:bg-accent-text forced-colors:data-[state=on]:border-[Highlight] forced-colors:data-[state=on]:after:hidden\" disabled=\"\" tabindex=\"-1\" data-radix-collection-item=\"\">B</button></div>"
const LEGACY_SUBTLE_VERTICAL = "<div dir=\"ltr\" role=\"radiogroup\" data-slot=\"toggle-group\" data-variant=\"subtle\" data-spacing=\"1\" data-orientation=\"vertical\" style=\"outline:none;--gap:1\" class=\"group/toggle-group flex w-fit flex-row items-center gap-[--spacing(var(--gap))] rounded-lg data-[size=sm]:rounded-md data-vertical:flex-col data-vertical:items-stretch\" tabindex=\"-1\"><button type=\"button\" data-state=\"off\" role=\"radio\" aria-checked=\"false\" data-slot=\"toggle-group-item\" data-variant=\"subtle\" data-size=\"default\" data-spacing=\"1\" class=\"group/toggle inline-flex items-center justify-center gap-1 text-sm font-medium whitespace-nowrap focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-invalid-ring dark:aria-invalid:ring-invalid-ring [&amp;_svg]:pointer-events-none [&amp;_svg]:shrink-0 [&amp;_svg:not([class*=&#x27;size-&#x27;])]:size-4 forced-colors:aria-pressed:border forced-colors:aria-pressed:border-[Highlight] forced-colors:data-[state=on]:border h-8 min-w-8 px-2 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 relative shrink-0 rounded-none border border-transparent bg-transparent text-muted-foreground shadow-none transition-colors hover:bg-transparent hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-foreground aria-pressed:hover:bg-transparent aria-checked:bg-transparent aria-checked:text-foreground aria-checked:hover:bg-transparent data-[state=on]:bg-transparent data-[state=on]:text-foreground data-[state=on]:hover:bg-transparent data-[state=on]:after:absolute data-[state=on]:after:inset-x-2 data-[state=on]:after:bottom-0 data-[state=on]:after:h-0.5 data-[state=on]:after:rounded-sm data-[state=on]:after:bg-accent-text forced-colors:data-[state=on]:border-[Highlight] forced-colors:data-[state=on]:after:hidden\" tabindex=\"-1\" data-radix-collection-item=\"\">A</button><button type=\"button\" data-state=\"on\" data-disabled=\"\" role=\"radio\" aria-checked=\"true\" data-slot=\"toggle-group-item\" data-variant=\"subtle\" data-size=\"default\" data-spacing=\"1\" class=\"group/toggle inline-flex items-center justify-center gap-1 text-sm font-medium whitespace-nowrap focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-invalid-ring dark:aria-invalid:ring-invalid-ring [&amp;_svg]:pointer-events-none [&amp;_svg]:shrink-0 [&amp;_svg:not([class*=&#x27;size-&#x27;])]:size-4 forced-colors:aria-pressed:border forced-colors:aria-pressed:border-[Highlight] forced-colors:data-[state=on]:border h-8 min-w-8 px-2 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 relative shrink-0 rounded-none border border-transparent bg-transparent text-muted-foreground shadow-none transition-colors hover:bg-transparent hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-foreground aria-pressed:hover:bg-transparent aria-checked:bg-transparent aria-checked:text-foreground aria-checked:hover:bg-transparent data-[state=on]:bg-transparent data-[state=on]:text-foreground data-[state=on]:hover:bg-transparent data-[state=on]:after:absolute data-[state=on]:after:inset-x-2 data-[state=on]:after:bottom-0 data-[state=on]:after:h-0.5 data-[state=on]:after:rounded-sm data-[state=on]:after:bg-accent-text forced-colors:data-[state=on]:border-[Highlight] forced-colors:data-[state=on]:after:hidden\" disabled=\"\" tabindex=\"-1\" data-radix-collection-item=\"\">B</button></div>"

const items = () => [
  h(ToggleGroupItem, { key: 'a', value: 'a' }, 'A'),
  h(ToggleGroupItem, { key: 'b', value: 'b', disabled: true }, 'B'),
]

describe('ToggleGroup existing variants', () => {
  it('renders_a_default_single_group_exactly_as_before', () => {
    const html = renderToStaticMarkup(h(ToggleGroup, { type: 'single', value: 'a', 'aria-label': 'x' }, ...items()))
    expect(html).toBe(LEGACY_DEFAULT)
  })

  it('renders_an_outline_multiple_group_exactly_as_before', () => {
    const html = renderToStaticMarkup(
      h(ToggleGroup, { type: 'multiple', variant: 'outline', size: 'sm', spacing: 0, className: 'w-full', value: ['b'] }, ...items()),
    )
    expect(html).toBe(LEGACY_OUTLINE_MULTIPLE)
  })

  it('renders_a_subtle_vertical_group_exactly_as_before', () => {
    const html = renderToStaticMarkup(
      h(ToggleGroup, { type: 'single', variant: 'subtle', orientation: 'vertical', defaultValue: 'b' }, ...items()),
    )
    expect(html).toBe(LEGACY_SUBTLE_VERTICAL)
  })
})

const segmented = (value?: string) =>
  renderToStaticMarkup(
    h(
      ToggleGroup,
      { type: 'single', variant: 'segmented', value, 'aria-label': 'Time box kind' },
      h(ToggleGroupItem, { value: 'none' }, 'None'),
      h(ToggleGroupItem, { value: 'duration' }, 'Duration'),
      h(ToggleGroupItem, { value: 'off', disabled: true }, 'Off'),
    ),
  )

const buttons = (html: string): string[] => html.match(/<button[^>]*>[^<]*<\/button>/g) ?? []

describe('ToggleGroup segmented', () => {
  it('is_a_named_radiogroup_of_radio_segments', () => {
    const html = segmented('none')
    expect(html).toMatch(/^<div[^>]* role="radiogroup"[^>]* aria-label="Time box kind"/)
    expect(buttons(html)).toHaveLength(3)
    for (const button of buttons(html)) expect(button).toContain('role="radio"')
  })

  it('marks_only_the_selected_segment_checked', () => {
    const [none, duration, off] = buttons(segmented('duration'))
    expect(none).toContain('aria-checked="false"')
    expect(duration).toContain('aria-checked="true"')
    expect(off).toContain('aria-checked="false"')
  })

  it('makes_only_the_checked_segment_a_tab_stop', () => {
    const [none, duration, off] = buttons(segmented('duration'))
    expect(none).toContain('tabindex="-1"')
    expect(duration).toContain('tabindex="0"')
    expect(off).toContain('tabindex="-1"')
  })

  it('leaves_no_segment_a_tab_stop_when_nothing_is_selected_so_the_group_takes_entry_focus', () => {
    for (const button of buttons(segmented())) expect(button).toContain('tabindex="-1"')
  })

  it('keeps_a_disabled_segment_unfocusable_and_unselectable', () => {
    const [, , off] = buttons(segmented('none'))
    expect(off).toContain('disabled=""')
  })

  it('keeps_every_label_whole_so_a_narrow_group_wraps_segments_and_never_splits_a_word', () => {
    const [, duration] = buttons(segmented('none'))
    expect(duration).toContain('>Duration</button>')
    expect(duration).toContain('whitespace-nowrap')
    expect(duration).toContain('shrink-0')
    expect(duration).toContain('min-h-6')
    expect(duration).toContain('text-center')
    for (const banned of ['break-words', 'break-all', 'truncate', 'text-ellipsis', 'whitespace-normal', 'min-w-0']) {
      expect(duration, banned).not.toMatch(new RegExp(`(^|[\\s"])${banned}([\\s"]|$)`))
    }
    expect(duration).not.toMatch(/[\s"]h-\d/)
  })

  it('wraps_whole_segments_onto_a_second_line_and_never_scrolls_sideways', () => {
    const html = segmented('none')
    const root = html.slice(0, html.indexOf('>') + 1)
    expect(root).toContain('flex-wrap')
    expect(root).toContain('overflow-hidden')
    expect(root).toContain('w-full')
    for (const button of buttons(html)) expect(button).toContain('grow')
  })

  it('draws_each_joining_divider_as_the_next_segments_leading_shadow_so_a_wrapped_row_keeps_its_dividers_and_no_negative_margin_is_needed', () => {
    const html = segmented('none')
    expect(html.slice(0, html.indexOf('>') + 1)).not.toContain('divide-x')
    for (const button of buttons(html)) {
      expect(button).toContain('shadow-[-1px_0_0_0_var(--color-input),0_-1px_0_0_var(--color-input)]')
      expect(button).not.toMatch(/[\s"]-m[a-z]?-/)
    }
  })

  it('paints_the_selected_segment_quietly_with_an_accent_fill_and_an_inset_bar_that_keeps_the_dividers', () => {
    const [none] = buttons(segmented('none'))
    expect(none).toContain('aria-checked:bg-accent')
    expect(none).toContain('aria-checked:text-accent-foreground')
    expect(none).toContain('aria-checked:hover:bg-accent')
    expect(none).toContain(
      'aria-checked:shadow-[inset_0_-3px_0_0_var(--color-active-indicator),-1px_0_0_0_var(--color-input),0_-1px_0_0_var(--color-input)]'
    )
    for (const loud of ['bg-primary', 'text-primary-foreground', 'bg-primary-hover-bg']) {
      expect(none, loud).not.toContain(loud)
    }
    expect(none).not.toContain('font-semibold')
  })

  it('keeps_a_visible_border_and_the_Highlight_fill_in_forced_colors_where_shadows_vanish', () => {
    const [none] = buttons(segmented('none'))
    expect(none).toContain('forced-colors:border-l')
    expect(none).toContain('forced-colors:border-t')
    expect(none).toContain('forced-colors:border-[CanvasText]')
    expect(none).toContain('forced-colors:aria-checked:bg-[Highlight]')
    expect(none).toContain('forced-colors:aria-checked:text-[HighlightText]')
  })

  it('keeps_a_24px_minimum_target', () => {
    for (const button of buttons(segmented('none'))) expect(button).toContain('min-h-6')
  })
})

describe('nextSegmentedValue', () => {
  it('ignores_an_empty_value_because_one_segment_is_always_selected', () => {
    expect(nextSegmentedValue('a', '')).toBeNull()
    expect(nextSegmentedValue(undefined, '')).toBeNull()
  })

  it('ignores_the_value_that_is_already_selected', () => {
    expect(nextSegmentedValue('a', 'a')).toBeNull()
  })

  it('moves_to_a_different_value', () => {
    expect(nextSegmentedValue('a', 'b')).toBe('b')
    expect(nextSegmentedValue(undefined, 'b')).toBe('b')
  })
})
