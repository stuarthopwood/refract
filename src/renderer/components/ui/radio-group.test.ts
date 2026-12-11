// No jsdom: items render to a string inside a Radix group, as RoleReasoningRadios.test.ts does.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RadioGroup, RadioGroupItem } from './radio-group'

function itemTag(variant: 'card' | 'bare' | 'tile', props: { disabled?: boolean } = {}): string {
  const html = renderToStaticMarkup(
    createElement(RadioGroup, { value: 'a' }, createElement(RadioGroupItem, { value: 'a', variant, ...props }))
  )
  return html.match(/<button[^>]*>/)?.[0] ?? ''
}

describe('RadioGroupItem tile variant (#2512)', () => {
  it('draws_the_checked_tile_with_a_foreground_border_and_a_Highlight_border_in_forced_colours', () => {
    const tag = itemTag('tile')
    expect(tag).toContain('data-state="checked"')
    expect(tag).toContain('data-[state=checked]:border-foreground')
    expect(tag).toContain('forced-colors:data-[state=checked]:border-[Highlight]')
  })

  it('does_not_use_the_low_contrast_primary_border_and_shows_a_visible_focus_ring_and_border', () => {
    const tag = itemTag('tile')
    expect(tag).not.toContain('border-primary')
    expect(tag).toContain('focus-visible:ring-ring')
    expect(tag).toContain('focus-visible:border-ring')
  })

  it('stacks_its_content_centred_and_anchors_the_absolutely_placed_radio_mark', () => {
    const tag = itemTag('tile')
    expect(tag).toContain('group/radio-item')
    expect(tag).toMatch(/\brelative\b/)
    expect(tag).toContain('flex-col')
    expect(tag).toContain('items-center')
  })

  it('dims_and_blocks_a_disabled_tile_and_keeps_it_from_lighting_on_hover', () => {
    const tag = itemTag('tile', { disabled: true })
    expect(tag).toContain('disabled:opacity-50')
    expect(tag).toContain('disabled:cursor-not-allowed')
    expect(tag).toContain('disabled:hover:bg-background')
    expect(tag).toContain('transition-colors')
    expect(tag).toMatch(/\bdisabled(=|\s|>)/)
  })

  it('leaves_the_card_variant_free_of_the_tile_classes', () => {
    expect(itemTag('card')).toContain('data-[state=checked]:border-primary')
  })
})
