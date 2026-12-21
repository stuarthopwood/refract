import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { cn } from '@/lib/utils'
import { Button, buttonVariants } from './button'

const SVG_SIZE = "[&_svg:not([class*='size-'])]:size-4"
const SVG_SIZE_12 = "[&_svg:not([class*='size-'])]:size-3"

// Every existing size's class string, pinned: a new size must not change what any of them render.
const PINNED_SIZES = {
  default: 'h-8 gap-2 px-2 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
  xs: `min-h-6 gap-1 rounded-md px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 ${SVG_SIZE}`,
  sm: `min-h-6 gap-1 rounded-md px-2 text-compact in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 ${SVG_SIZE}`,
  lg: 'h-9 gap-2 px-2 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
  icon: 'size-8',
  'icon-xs': `size-6 rounded-md in-data-[slot=button-group]:rounded-lg ${SVG_SIZE}`,
  'icon-sm': 'size-6 rounded-md in-data-[slot=button-group]:rounded-lg',
  'icon-lg': 'size-9',
  'icon-xl': "size-10 rounded-lg [&_svg:not([class*='size-'])]:size-6"
} as const

const tokens = (classes: string): string[] => classes.split(' ').filter((token) => token !== '')
const isHorizontalPadding = (token: string): boolean => /(^|:)(px|pl|pr|ps|pe)-/.test(token)

describe('buttonVariants size', () => {
  it.each(Object.entries(PINNED_SIZES))('the_%s_size_keeps_its_exact_classes', (size, classes) => {
    const output = buttonVariants({ size: size as keyof typeof PINNED_SIZES })
    expect(output.endsWith(` ${classes}`)).toBe(true)
  })

  it('the_compact_xs_size_is_xs_with_4px_inline_padding_and_a_12px_default_icon', () => {
    const xs = tokens(buttonVariants({ size: 'xs' }))
    const compact = tokens(buttonVariants({ size: 'xs-compact' }))

    expect(compact).toContain('px-1')
    expect(compact).not.toContain('px-2')
    // The icon-slot padding utilities would put 8px back beside an icon.
    expect(compact).not.toContain('has-data-[icon=inline-end]:pr-2')
    expect(compact).not.toContain('has-data-[icon=inline-start]:pl-2')
    const iconSizes = [SVG_SIZE, SVG_SIZE_12]
    expect(compact.filter((token) => !isHorizontalPadding(token) && !iconSizes.includes(token))).toEqual(xs.filter((token) => !isHorizontalPadding(token) && !iconSizes.includes(token)))
    // The base string carries a 16px default, so the size must win once merged the way Button merges it.
    const merged = tokens(cn(buttonVariants({ size: 'xs-compact' })))
    expect(merged).toContain(SVG_SIZE_12)
    expect(merged).not.toContain(SVG_SIZE)
  })
})

describe('buttonVariants ghost-destructive-muted', () => {
  const classes = tokens(buttonVariants({ variant: 'ghost-destructive-muted' }))

  it('rests_muted_and_turns_destructive_on_hover_and_keyboard_focus', () => {
    expect(classes).toContain('text-muted-foreground')
    expect(classes).toContain('hover:text-destructive')
    expect(classes).toContain('focus-visible:text-destructive')
  })

  it('an_aria_disabled_button_stays_muted_and_unfilled_on_hover_and_focus', () => {
    // Mutation: drop either `aria-disabled:` neutraliser; a delete in flight would then turn red like a live one.
    expect(classes).toContain('aria-disabled:hover:text-muted-foreground')
    expect(classes).toContain('aria-disabled:focus-visible:text-muted-foreground')
    expect(classes).toContain('aria-disabled:hover:bg-transparent')
  })

  it('the_hover_wash_is_the_menu_token_with_no_muted_or_dark_row_twin', () => {
    // Mutation: put `hover:bg-muted` back; it is invisible on the popover's `--menu-surface`.
    expect(classes).toContain('hover:bg-menu-hover')
    expect(classes).not.toContain('hover:bg-muted')
    expect(classes.some((token) => token.startsWith('dark:') && token.includes('hover'))).toBe(false)
  })
})

describe('buttonVariants ghost-muted', () => {
  const classes = tokens(buttonVariants({ variant: 'ghost-muted' }))

  it('rests_muted_and_brightens_on_hover_keyboard_focus_and_an_open_drawer', () => {
    // Mutation: drop one of the brighten states; the control would stay dim while its drawer is open or under the keyboard.
    expect(classes).toContain('text-muted-foreground')
    for (const state of ['hover:text-foreground', 'focus-visible:text-foreground', 'aria-expanded:text-foreground']) expect(classes).toContain(state)
  })

  it('a_disabled_control_is_dimmed_to_80_percent_never_50_which_fails_contrast', () => {
    // Mutation: use `disabled:opacity-50` or leave only the base opacity-50.
    expect(classes).toContain('aria-disabled:opacity-80')
    expect(classes).toContain('disabled:opacity-80')
    expect(classes).not.toContain('aria-disabled:opacity-50')
  })

  it('an_aria_disabled_control_stays_muted_and_unfilled_on_hover_and_focus', () => {
    for (const state of ['aria-disabled:hover:text-muted-foreground', 'aria-disabled:focus-visible:text-muted-foreground', 'aria-disabled:hover:bg-transparent']) expect(classes).toContain(state)
  })
})

describe('buttonVariants aria-disabled cue', () => {
  it.each(['default', 'ghost', 'text-destructive'] as const)('the_%s_variant_dims_to_80_percent_when_aria_disabled', (variant) => {
    // Mutation: drop the opacity token; an aria-disabled button (still focusable) would then look live.
    const classes = tokens(buttonVariants({ variant }))
    expect(classes).toContain('aria-disabled:opacity-80')
    expect(classes).not.toContain('aria-disabled:opacity-50')
  })
})

describe('buttonVariants ghost-menu', () => {
  const classes = tokens(buttonVariants({ variant: 'ghost-menu' }))

  it('hover_and_the_current_fill_wash_with_the_menu_token_never_muted', () => {
    // Mutation: swap any `menu-hover` for `muted`; the wash then vanishes on `--menu-surface`.
    expect(classes).toContain('hover:bg-menu-hover')
    expect(classes).toContain('aria-[current=true]:bg-menu-hover')
    expect(classes.filter((token) => token.includes('bg-muted'))).toEqual([])
  })

  it('a_current_aria_disabled_row_keeps_its_fill_on_hover_while_other_disabled_rows_stay_clear', () => {
    // Mutation: drop either token; the Current row's fill would clear on hover (or a busy row would light up).
    expect(classes).toContain('aria-[current=true]:aria-disabled:hover:bg-menu-hover')
    expect(classes).toContain('aria-disabled:hover:bg-transparent')
  })
})

describe('buttonVariants row size', () => {
  it('is_the_one_full_height_left_marker_geometry_the_popover_rows_and_actions_share', () => {
    // Mutation: change the height, marker edge or padding; the actions and rows would no longer start on one edge.
    const row = tokens(buttonVariants({ size: 'row' }))
    for (const token of ['h-7', 'justify-start', 'rounded-none', 'border-0', 'border-l-2', 'px-2', 'text-xs']) expect(row).toContain(token)
  })
})

describe('buttonVariants ghost current row', () => {
  const classes = tokens(buttonVariants({ variant: 'ghost' }))

  it('a_current_aria_disabled_ghost_keeps_its_selected_fill_on_hover_in_both_themes', () => {
    // Mutation: drop either twin; hovering the Current row would then clear its fill (the aria-disabled neutraliser outranks `aria-[current=true]:bg-muted`).
    expect(classes).toContain('aria-[current=true]:aria-disabled:hover:bg-muted')
    expect(classes).toContain('dark:aria-[current=true]:aria-disabled:hover:bg-muted')
  })

  it('a_destructive_muted_ghost_has_no_unpaired_expanded_fill', () => {
    expect(tokens(buttonVariants({ variant: 'ghost-destructive-muted' }))).not.toContain('aria-expanded:bg-muted')
  })
})

describe('Button loading', () => {
  const classesOf = (props: { loading?: boolean }): string[] => {
    const markup = renderToStaticMarkup(createElement(Button, props, 'Save'))
    return (/class="([^"]*)"/.exec(markup)?.[1] ?? '').split(' ')
  }

  it('a_busy_button_dims_but_a_focused_one_returns_to_full_opacity_so_its_ring_is_not_dimmed', () => {
    // Mutation: drop `focus-visible:opacity-100` from the loading branch.
    const busy = classesOf({ loading: true })
    expect(busy).toContain('opacity-50')
    expect(busy).toContain('focus-visible:opacity-100')
  })

  it('an_idle_button_gets_neither_loading_class', () => {
    const idle = classesOf({ loading: false })
    expect(idle).not.toContain('focus-visible:opacity-100')
    expect(idle).not.toContain('opacity-50')
  })

  it('an_xs_compact_loading_button_sizes_its_unsized_spinner_to_12px_without_a_caller_class', () => {
    // Mutation: put the xs-compact icon size back to size-4.
    const markup = renderToStaticMarkup(createElement(Button, { loading: true, size: 'xs-compact' }, 'Run')).replaceAll('&#x27;', "'").replaceAll('&amp;', '&')
    const classes = (/<button[^>]*class="([^"]*)"/.exec(markup)?.[1] ?? '').split(' ')
    const svgClass = /<svg[^>]*class="([^"]*)"/.exec(markup)?.[1] ?? ''
    expect(classes).toContain(SVG_SIZE_12)
    expect(classes).not.toContain(SVG_SIZE)
    // The spinner carries no size class of its own, so the button's size rule is what sizes it.
    expect(svgClass).not.toMatch(/(^|\s)size-/)
  })

  it('a_corner_spinner_is_pinned_to_the_top_left_of_a_relative_button_and_an_inline_one_is_not', () => {
    // Mutation: drop `relative` (the spinner escapes to the page) or apply the classes to an inline spinner (it leaves the label's flow).
    const render = (spinnerPlacement?: 'inline' | 'corner') => renderToStaticMarkup(createElement(Button, { loading: true, spinnerPlacement }, 'Add'))
    const corner = render('corner')
    expect(/<button[^>]*class="([^"]*)"/.exec(corner)?.[1]?.split(' ')).toContain('relative')
    expect(/<svg[^>]*class="([^"]*)"/.exec(corner)?.[1]).toMatch(/\babsolute\b.*\btop-1\b.*\bleft-1\b/)
    for (const inline of [render(), render('inline')]) {
      expect(/<button[^>]*class="([^"]*)"/.exec(inline)?.[1]?.split(' ')).not.toContain('relative')
      expect(/<svg[^>]*class="([^"]*)"/.exec(inline)?.[1]).not.toContain('absolute')
    }
  })
})

describe('buttonVariants tile size', () => {
  // The character picker's Add avatar tile: same footprint as a RadioGroupItem tile, but dashed.
  const merged = tokens(cn(buttonVariants({ variant: 'ghost-muted', size: 'tile' })))

  it('has_the_picture_over_label_tile_footprint_of_a_radio_tile', () => {
    // Mutation: drop `pt-6`; the Add tile's well would sit higher than its neighbours'.
    for (const token of ['h-auto', 'w-full', 'flex-col', 'items-center', 'p-2', 'pt-6', 'text-xs', 'rounded-lg']) expect(merged).toContain(token)
  })

  it('draws_a_dashed_border_in_the_border_colour_not_a_transparent_one', () => {
    // Mutation: drop `border-border`; the base `border-transparent` would hide the dashes.
    expect(merged).toContain('border-dashed')
    expect(merged).toContain('border-border')
    expect(merged).not.toContain('border-transparent')
  })

  it('lets_a_two_word_label_wrap_instead_of_overflowing_the_tile', () => {
    expect(merged).toContain('whitespace-normal')
    expect(merged).not.toContain('whitespace-nowrap')
  })
})
