import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { StatCard } from './StatCard'

describe('StatCard trend', () => {
  it('says_the_direction_in_words_next_to_an_arrow_that_is_hidden_from_readers', () => {
    const html = renderToStaticMarkup(
      createElement(StatCard, { label: 'Spend', value: '$3', trend: { direction: 'down', text: 'Down 4% on the previous period' } })
    )

    expect(html).toContain('Down 4% on the previous period')
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/)
  })

  it('includes_the_trend_in_the_card_description_so_it_is_read_with_the_value', () => {
    const html = renderToStaticMarkup(
      createElement(StatCard, { label: 'Spend', value: '$3', trend: { direction: 'up', text: 'Up 1%' } })
    )
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1]?.split(' ') ?? []

    expect(describedBy).toHaveLength(2)
    for (const id of describedBy) expect(html).toContain(`id="${id}"`)
  })

  it('renders_no_trend_line_when_there_is_none', () => {
    const html = renderToStaticMarkup(createElement(StatCard, { label: 'Spend', value: '$3', trend: null }))

    expect(html).not.toContain('<svg')
  })
})

describe('StatCard detail', () => {
  it('renders_the_detail_as_a_second_muted_line_after_the_caption', () => {
    const html = renderToStaticMarkup(createElement(StatCard, { label: 'Live', value: '5 min', caption: 'Est. $1.00', detail: 'Gemini 2 min · Local 3 min' }))

    expect(html.indexOf('Est. $1.00')).toBeLessThan(html.indexOf('Gemini 2 min · Local 3 min'))
  })

  it('includes_the_detail_in_the_card_description_so_it_is_read_with_the_value', () => {
    const html = renderToStaticMarkup(createElement(StatCard, { label: 'Live', value: '5 min', detail: 'Gemini 2 min' }))
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1]?.split(' ') ?? []

    expect(describedBy).toHaveLength(2)
    for (const id of describedBy) expect(html).toContain(`id="${id}"`)
  })

  it('renders_no_detail_line_when_there_is_none', () => {
    const html = renderToStaticMarkup(createElement(StatCard, { label: 'Live', value: '5 min' }))
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1]?.split(' ') ?? []

    expect(describedBy).toHaveLength(1)
    expect(html.match(/<p /g)).toHaveLength(2)
  })
})
