// The repo has no jsdom, so the markup is rendered to a string. Named `.ts` because vitest only includes `*.test.ts`.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { UsageSummary } from '../../../shared/ipc-usage'
import { HeadlineCards } from './HeadlineCards'

const summary: UsageSummary = {
  spendUsd: 1,
  credits: 0,
  calls: 10,
  totalTokens: 1000,
  cacheHitRate: 0.5,
  avgContextPerCall: 100,
  toolCalls: 1_300,
  toolResolved: 1_234,
  toolErrorRate: 0.1,
  refractResolved: 200,
  refractErrors: 3,
  refractRepaired: 5,
  activeDays: 2,
  sessions: 3,
  monthToDateUsd: 1,
  monthActiveDays: 2
}

describe('HeadlineCards tool error rate', () => {
  it('says the rate is over the calls that have a result, not over every call', () => {
    const html = renderToStaticMarkup(createElement(HeadlineCards, { summary, jokes: false }))

    expect(html).toContain('Over 1,234 calls with a result.')
  })

  it('puts the joke line before the denominator when jokes are on', () => {
    const html = renderToStaticMarkup(createElement(HeadlineCards, { summary, jokes: true }))

    expect(html).toMatch(/Tools are tripping over their laces\. Over 1,234 calls with a result\./)
  })

  it("names Refract's own rate and repair count on the card", () => {
    const html = renderToStaticMarkup(createElement(HeadlineCards, { summary, jokes: false }))

    expect(html).toContain("Refract&#x27;s own tools: 1.5% failed over 200. 5 repaired before running.")
  })

  it('leaves out the repair count when nothing was repaired', () => {
    const html = renderToStaticMarkup(createElement(HeadlineCards, { summary: { ...summary, refractRepaired: 0 }, jokes: false }))

    expect(html).toContain('failed over 200.')
    expect(html).not.toContain('repaired before running')
  })

  it('drops the Refract line when none of its calls has a result', () => {
    const html = renderToStaticMarkup(createElement(HeadlineCards, { summary: { ...summary, refractResolved: 0, refractErrors: 0 }, jokes: false }))

    expect(html).not.toContain('Refract&#x27;s own tools')
  })
})

describe('HeadlineCards trends and sparklines', () => {
  const day = (d: number): number => new Date(2026, 10, d, 12).getTime()
  const buckets = [
    { bucketStart: day(3), byModel: [{ model: 'm', usd: 1, credits: 0, tokens: 10 }] },
    { bucketStart: day(4), byModel: [{ model: 'm', usd: 2, credits: 0, tokens: 20 }] }
  ]

  it('shows_an_arrow_and_text_trend_when_a_previous_window_is_given', () => {
    const html = renderToStaticMarkup(createElement(HeadlineCards, { summary, previous: { ...summary, spendUsd: 0.5 }, jokes: false }))

    expect(html).toContain('Up 100% on the previous period')
  })

  it('shows_no_trend_without_a_previous_window', () => {
    const html = renderToStaticMarkup(createElement(HeadlineCards, { summary, previous: null, jokes: false }))

    expect(html).not.toContain('on the previous period')
  })

  it('draws_a_sparkline_only_on_the_spend_and_token_tiles', () => {
    const html = renderToStaticMarkup(createElement(HeadlineCards, { summary, buckets, jokes: false }))

    expect(html).toContain('Spend per day')
    expect(html).toContain('Tokens per day')
    expect(html.match(/<polyline/g)).toHaveLength(2)
  })

  it('draws_no_sparkline_for_a_single_bucket', () => {
    const html = renderToStaticMarkup(createElement(HeadlineCards, { summary, buckets: buckets.slice(0, 1), jokes: false }))

    expect(html).not.toContain('<polyline')
  })
})
