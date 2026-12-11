// The shared line-2 rail: text shrinks, counts never do, and the dot shows only between parts that are present.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { MetaRail } from './MetaRail'

const draw = (props: Parameters<typeof MetaRail>[0]) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(MetaRail, props)))
const dots = (html: string) => html.match(/aria-hidden/g)?.length ?? 0

describe('MetaRail', () => {
  it('draws nothing when no part is present', () => {
    expect(draw({})).toBe('')
    expect(draw({ text: '', counts: null, trailing: null })).toBe('')
  })

  it('draws a lone trailing slot without a dot, taking the shrinking width', () => {
    const html = draw({ trailing: 'feat/x' })
    expect(dots(html)).toBe(0)
    expect(html).toContain('feat/x')
    expect(html).toContain('truncate min-w-0')
    expect(html).not.toContain('max-w-[45%]')
  })

  it('keeps counts in a non-shrinking, tabular segment and the text in a truncating one', () => {
    const html = draw({ text: 'Priya Shah · Test lead', counts: '2 subagents' })
    expect(html).toMatch(/shrink-0 whitespace-nowrap tabular-nums[^>]*>2 subagents</)
    expect(html).toMatch(/min-w-0 truncate[^>]*>Priya Shah · Test lead</)
    expect(html.indexOf('Priya Shah')).toBeLessThan(html.indexOf('2 subagents'))
    expect(dots(html)).toBe(1)
  })

  it('puts tabular-nums on the counts only', () => {
    expect(draw({ text: 'Priya Shah', counts: '2 lanes' }).match(/tabular-nums/g)).toHaveLength(1)
    expect(draw({ text: 'Priya Shah', trailing: 'feat/x' })).not.toContain('tabular-nums')
  })

  it('puts a dot between each pair of neighbouring parts, in order text, counts, trailing', () => {
    const html = draw({ text: 'Priya', counts: '2 lanes', trailing: 'feat/x' })
    expect(dots(html)).toBe(2)
    expect(html.indexOf('Priya')).toBeLessThan(html.indexOf('2 lanes'))
    expect(html.indexOf('2 lanes')).toBeLessThan(html.indexOf('feat/x'))
  })

  it('draws no dot after counts when nothing trails, nor before counts when no text leads', () => {
    expect(dots(draw({ counts: '2 lanes' }))).toBe(0)
    expect(dots(draw({ text: 'Priya', counts: '2 lanes' }))).toBe(1)
    expect(dots(draw({ counts: '2 lanes', trailing: 'feat/x' }))).toBe(1)
  })

  it('caps the trailing slot at 45% only while text leads it, and keeps a counts-only lead from shrinking', () => {
    expect(draw({ text: 'Priya', trailing: 'feat/x' })).toContain('max-w-[45%] flex-none')
    const countsLead = draw({ counts: '2 lanes', trailing: 'feat/x' })
    expect(countsLead).not.toContain('max-w-[45%]')
    expect(countsLead).toMatch(/class="flex items-baseline gap-1 shrink-0"/)
  })

  it('puts the test id on the text and counts without the trailing slot', () => {
    const html = draw({ text: 'Priya', counts: '2 lanes', trailing: 'feat/x', testId: 'lead' })
    expect(html.match(/data-testid="lead"/g)).toHaveLength(1)
    expect(html.indexOf('data-testid="lead"')).toBeLessThan(html.indexOf('Priya'))
    expect(html.indexOf('2 lanes')).toBeLessThan(html.indexOf('feat/x'))
  })
})
