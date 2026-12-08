import { describe, expect, it } from 'vitest'
import { buttonVariants } from './button'

const SVG_SIZE = "[&_svg:not([class*='size-'])]:size-4"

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

  it('the_compact_xs_size_is_xs_with_4px_inline_padding_instead_of_8px', () => {
    const xs = tokens(buttonVariants({ size: 'xs' }))
    const compact = tokens(buttonVariants({ size: 'xs-compact' }))

    expect(compact).toContain('px-1')
    expect(compact).not.toContain('px-2')
    // The icon-slot padding utilities would put 8px back beside an icon.
    expect(compact).not.toContain('has-data-[icon=inline-end]:pr-2')
    expect(compact).not.toContain('has-data-[icon=inline-start]:pl-2')
    expect(compact.filter((token) => !isHorizontalPadding(token))).toEqual(xs.filter((token) => !isHorizontalPadding(token)))
  })
})
