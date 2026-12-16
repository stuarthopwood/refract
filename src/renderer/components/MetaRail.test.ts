// The shared line-2 rail: text shrinks, counts never do, and the dot shows only between parts that are present.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { markupText } from '@/features/settings/markupText'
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
    expect(html).toContain('min-w-0 truncate')
    expect(html).not.toContain('max-w-[45%]')
  })

  it('keeps counts in a non-shrinking, tabular segment and the text in a high-shrink, min-w-0 one', () => {
    const html = draw({ text: 'Priya Shah · Test lead', counts: '2 subagents' })
    expect(html).toMatch(/shrink-0 whitespace-nowrap tabular-nums[^>]*>2 subagents</)
    expect(html).toMatch(/class="flex min-w-0 shrink-\[999\][^"]*"/)
    expect(html).toMatch(/min-w-0 truncate[^>]*>Priya Shah · Test lead</)
    expect(html.indexOf('Priya Shah')).toBeLessThan(html.indexOf('2 subagents'))
    expect(dots(html)).toBe(1)
  })

  it('lets the text and its dot give way together: the dot is inside the clipped, shrinking text segment', () => {
    const html = draw({ text: 'Priya', counts: '2 lanes' })
    expect(html).toMatch(/overflow-hidden[^>]*>.*Priya.*aria-hidden.*<\/span><span[^>]*whitespace-nowrap/)
  })

  it('keeps tabular figures on the text so a collapsed roll-up lines up', () => {
    expect(draw({ text: '1 needs you · 2 children' })).toContain('tabular-nums')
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

  it('caps the trailing slot at 45% only while text leads it, and never gives it flex-none', () => {
    const withText = draw({ text: 'Priya', trailing: 'feat/x' })
    expect(withText).toMatch(/class="min-w-0 truncate max-w-\[45%\]"[^>]*>feat\/x</)
    expect(withText).not.toContain('flex-none')
    const countsLead = draw({ counts: '2 lanes', trailing: 'feat/x' })
    expect(countsLead).not.toContain('max-w-[45%]')
    expect(countsLead).not.toContain('flex-none')
  })

  it('puts the test id on the counts when present, otherwise on the text, never on the trailing slot', () => {
    const both = draw({ text: 'Priya', counts: '2 lanes', trailing: 'feat/x', testId: 'lead' })
    expect(both.match(/data-testid="lead"/g)).toHaveLength(1)
    expect(both).toMatch(/data-testid="lead"[^>]*>2 lanes</)
    const textOnly = draw({ text: 'Priya', testId: 'lead' })
    expect(textOnly.match(/data-testid="lead"/g)).toHaveLength(1)
    expect(textOnly.indexOf('data-testid="lead"')).toBeLessThan(textOnly.indexOf('Priya'))
  })

  describe('countsIcon', () => {
    const icon = createElement('svg', { 'data-testid': 'lead-icon' })

    // Captured from MetaRail on origin/main, before `countsIcon` existed.
    const BEFORE_COUNTS_ICON =
      '<span class="flex min-w-0 items-baseline text-xs"><span class="flex min-w-0 shrink-[999] items-baseline overflow-hidden tabular-nums"><span class="block min-w-0 truncate" data-state="closed" data-slot="tooltip-trigger">Priya</span><span aria-hidden="true" class="shrink-0 px-1">·</span></span><span data-testid="lead" class="shrink-0 whitespace-nowrap tabular-nums">2 lanes</span><span aria-hidden="true" class="shrink-0 px-1">·</span><span class="min-w-0 truncate max-w-[45%]">feat/x</span></span>'

    it('draws exactly the markup the rail drew before the icon existed when no icon is given', () => {
      const props = { text: 'Priya', counts: '2 lanes', trailing: 'feat/x', testId: 'lead' }
      expect(draw(props)).toBe(BEFORE_COUNTS_ICON)
      expect(draw({ ...props, countsIcon: undefined })).toBe(BEFORE_COUNTS_ICON)
    })

    it('puts the icon before the counts inside the counts segment, hidden from assistive tech, with the text unchanged', () => {
      const html = draw({ counts: '2 lanes', countsIcon: icon, testId: 'lead' })
      expect(html).toMatch(/data-testid="lead"[^>]*><span aria-hidden="true" class="[^"]*size-3[^"]*shrink-0[^"]*"><svg[^>]*><\/svg><\/span>2 lanes<\/span>/)
      expect(markupText(html)).toBe('2 lanes')
    })

    it('draws no icon while no counts show', () => {
      expect(draw({ text: 'Priya', trailing: 'feat/x', countsIcon: icon })).not.toContain('<svg')
    })
  })
})
