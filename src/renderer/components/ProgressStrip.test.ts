// The repo has no jsdom: the strip is rendered to a string and the markup is asserted on; the live
// region's effect is covered through its pure `nextAnnouncement` reducer.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { MERGE_ABOVE, mergeDoneRuns, nextAnnouncement, ProgressStrip, SEGMENT_CLASS, type ProgressSegmentState, type ProgressStripProps, type SegmentBlock } from './ProgressStrip'

function render(props: Partial<ProgressStripProps> = {}) {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ProgressStrip, { value: 1, max: 4, label: '1/4 done', ...props })))
}

describe('ProgressStrip segments', () => {
  const segments = ['done', 'running', 'queued'] as const

  it('draws one aria-hidden segment per entry, in order', () => {
    const html = render({ segments, value: 1, max: 3 })
    const states = [...html.matchAll(/<span aria-hidden="true" data-segment="(\w+)"/g)].map((match) => match[1])
    expect(states).toEqual(['done', 'running', 'queued'])
  })

  it('maps done to a solid success fill, queued to a muted-foreground edge on the muted surface, running to a pulsing outline', () => {
    const html = render({ segments })
    expect(html).toMatch(/data-segment="done"[^>]*class="[^"]*bg-severity-success-fill/)
    expect(html).toMatch(/data-segment="queued"[^>]*class="[^"]*border-muted-foreground[^"]*bg-muted/)
    const running = html.match(/data-segment="running"[^>]*class="([^"]*)"/)![1]
    expect(running).toContain('border-2')
    expect(running).toContain('border-accent-text')
    expect(running).toContain('animate-pulse')
  })

  it('keeps the queued edge off the 1.39:1 divider token, which is below the 3:1 non-text floor', () => {
    expect(SEGMENT_CLASS.queued).not.toContain('border-divider')
  })

  it('tells the three states apart without fills under forced colours: thick solid, dashed, highlight outline', () => {
    expect(SEGMENT_CLASS.done).toContain('forced-colors:border-4')
    expect(SEGMENT_CLASS.done).toContain('forced-colors:border-solid')
    expect(SEGMENT_CLASS.queued).toContain('forced-colors:border-dashed')
    expect(SEGMENT_CLASS.running).toContain('forced-colors:border-[Highlight]')
    expect(SEGMENT_CLASS.running).not.toContain('forced-colors:border-dashed')
  })

  it('stops the running pulse under reduced motion and keeps the outline', () => {
    const running = render({ segments }).match(/data-segment="running"[^>]*class="([^"]*)"/)![1]
    expect(running).toContain('motion-reduce:animate-none')
    expect(running).toContain('border-accent-text')
  })

  it('does not pulse the done or queued segments', () => {
    const html = render({ segments })
    expect(html.match(/data-segment="done"[^>]*class="([^"]*)"/)![1]).not.toContain('animate-pulse')
    expect(html.match(/data-segment="queued"[^>]*class="([^"]*)"/)![1]).not.toContain('animate-pulse')
  })

  it('draws a slim h-1 bar on one row beside the label, never the h-2 stacked bar (#2318)', () => {
    // Mutation: restore the h-2 chunky bar or stack the label above it.
    const html = render({ segments, value: 1, max: 3 })
    expect(html).toMatch(/role="progressbar"[^>]*class="[^"]*\bh-1\b/)
    expect(html).not.toMatch(/role="progressbar"[^>]*class="[^"]*\bh-2\b/)
    expect(html).toMatch(/^<div class="flex items-center gap-2/)
    expect(html.indexOf('1/4 done')).toBeLessThan(html.indexOf('role="progressbar"'))
  })

  it('keeps the progressbar role, label and values and takes a custom aria-valuetext', () => {
    const html = render({ segments, value: 1, max: 3, valueText: '1 of 3 stages done', label: '1/3 done' })
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuemin="0"')
    expect(html).toContain('aria-valuemax="3"')
    expect(html).toContain('aria-valuenow="1"')
    expect(html).toContain('aria-valuetext="1 of 3 stages done"')
    expect(html).toMatch(/aria-labelledby="[^"]+"/)
    expect(html).toContain('1/3 done')
  })

  it('uses theme tokens only, never a hex colour', () => {
    expect(render({ segments })).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })
})

describe('ProgressStrip segmentLabels (FR-216)', () => {
  const segments = ['done', 'running', 'queued'] as const
  const segmentLabels = ['Stage 1 · Audit · Done · 2m 3s', 'Stage 2 · Fix · Running', 'Stage 3 · Ship · Queued']
  const renderLabelled = (props: Partial<ProgressStripProps> = {}) =>
    renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ProgressStrip, { value: 1, max: 3, label: '1/3 done', segments, segmentLabels, ...props })))

  it('lists every label once for assistive tech and points the one progressbar at the list', () => {
    // Mutation: drop the aria-describedby, or render the list per segment so the bar names itself.
    const html = renderLabelled()
    const describedBy = html.match(/role="progressbar"[^>]*aria-describedby="([^"]+)"/)?.[1]
    expect(describedBy).toBeDefined()
    expect(html).toContain(`<ul id="${describedBy}" aria-hidden="true" class="sr-only">`)
    for (const label of segmentLabels) expect(html).toContain(`<li>${label}</li>`)
    expect(html.match(/role="progressbar"/g)).toHaveLength(1)
  })

  it('keeps the segments aria-hidden so the list is the only spoken copy', () => {
    const states = [...renderLabelled().matchAll(/<span aria-hidden="true"[^>]*data-segment="(\w+)"/g)].map((match) => match[1])
    expect(states).toEqual(['done', 'running', 'queued'])
  })

  it('adds nothing without labels, and skips the tooltip for a block with no entry', () => {
    // Mutation: always emit aria-describedby, or wrap a label-less block in a Tooltip.
    expect(render({ segments })).not.toContain('aria-describedby')
    expect(renderLabelled({ segmentLabels: undefined })).not.toContain('<ul')
    const partial = renderLabelled({ segmentLabels: ['Stage 1 · Audit · Done'] })
    expect(partial.match(/data-state=/g)).toHaveLength(1)
  })

  it('makes a labelled block a hover target taller than the 4px bar, reaching down only so it never covers the header', () => {
    // Mutation: extend the pseudo-element above the block again.
    const html = renderLabelled()
    expect(html).toMatch(/data-segment="done"[^>]*class="[^"]*before:-bottom-2/)
    expect(html).not.toContain('before:-inset-y-2')
  })
})

describe('mergeDoneRuns (#2668)', () => {
  const runLabel = (count: number) => `${count} done`
  const states = (blocks: SegmentBlock[]) => blocks.map((block) => `${block.state}${block.count > 1 ? `x${block.count}` : ''}`)

  it('keeps one block per segment up to the limit', () => {
    // Mutation: merge at `>=` instead of `>`.
    const segments: ProgressSegmentState[] = Array.from({ length: MERGE_ABOVE }, () => 'done')
    expect(mergeDoneRuns(segments, undefined, runLabel)).toHaveLength(MERGE_ABOVE)
  })

  it('merges each run of consecutive done segments above the limit, and never a running or queued one', () => {
    // Mutation: merge across a running or queued segment, or merge those states too.
    const segments: ProgressSegmentState[] = [...Array.from<ProgressSegmentState>({ length: 20 }).fill('done'), 'queued', 'done', 'done', 'running', 'queued', 'done']
    expect(states(mergeDoneRuns(segments, undefined, runLabel))).toEqual(['donex20', 'queued', 'donex2', 'running', 'queued', 'done'])
  })

  it('labels a merged run by its count and a single block by its own label', () => {
    const labels = Array.from({ length: 26 }, (_, index) => `Stage ${index + 1}`)
    const segments: ProgressSegmentState[] = [...Array.from<ProgressSegmentState>({ length: 24 }).fill('done'), 'running', 'queued']
    const blocks = mergeDoneRuns(segments, labels, runLabel)
    expect(blocks.map((block) => block.label)).toEqual(['24 done', 'Stage 25', 'Stage 26'])
  })

  it('draws a merged run as one block that grows with its count', () => {
    // Mutation: drop the flex-grow, so a 100-Stage run shrinks to one equal block.
    const segments: ProgressSegmentState[] = [...Array.from<ProgressSegmentState>({ length: 30 }).fill('done'), 'running']
    const html = render({ segments, value: 30, max: 31 })
    expect(html.match(/data-segment=/g)).toHaveLength(2)
    expect(html).toMatch(/data-segment="done" data-count="30" style="flex-grow:30"/)
  })

  it('merges exactly MERGE_ABOVE + 1 all-done segments into one labelled block with its count', () => {
    // Mutation: merge at `>=`, or forget the run's count and tooltip text.
    const segments: ProgressSegmentState[] = Array.from<ProgressSegmentState>({ length: MERGE_ABOVE + 1 }).fill('done')
    const labels = segments.map((_, index) => `Stage ${index + 1}`)
    const blocks = mergeDoneRuns(segments, labels, runLabel)
    expect(blocks).toEqual([{ state: 'done', count: 25, label: '25 done' }])
    const html = render({ segments, segmentLabels: labels, value: 25, max: 25, runLabel })
    expect(html.match(/data-segment=/g)).toHaveLength(1)
    expect(html).toContain('data-count="25"')
    expect(html.match(/data-state=/g)).toHaveLength(1)
  })

  it('leaves a not-done segment between done runs as its own block, whatever its place', () => {
    // Mutation: merge across a queued segment, which is how a failed Stage reads.
    const segments: ProgressSegmentState[] = Array.from<ProgressSegmentState>({ length: 27 }).fill('done')
    segments[0] = 'queued'
    segments[13] = 'queued'
    segments[26] = 'queued'
    expect(states(mergeDoneRuns(segments, undefined, runLabel))).toEqual(['queued', 'donex12', 'queued', 'donex12', 'queued'])
  })

  it('returns no blocks for no segments, and draws none', () => {
    expect(mergeDoneRuns([], undefined, runLabel)).toEqual([])
    expect(render({ segments: [], value: 0, max: 0 })).not.toContain('data-segment')
  })

  it('keeps a floor under every non-done block in a long chain, and lets only a merged run shrink to nothing', () => {
    // Mutation: give every block `min-w-0` again, so 30 running and queued Stages shrink out of sight.
    const segments: ProgressSegmentState[] = Array.from({ length: 30 }, (_, index) => (index % 2 === 0 ? 'running' : 'queued'))
    const nonDone = [...render({ segments, value: 0, max: 30 }).matchAll(/data-segment="(?:running|queued)"[^>]*class="([^"]*)"/g)].map((match) => match[1]!)
    expect(nonDone).toHaveLength(30)
    for (const className of nonDone) {
      expect(className).toMatch(/\bmin-w-px\b/)
      expect(className).not.toMatch(/\bmin-w-0\b/)
    }
    const merged = render({ segments: [...Array.from<ProgressSegmentState>({ length: 25 }).fill('done'), 'running'], value: 25, max: 26 })
    expect(merged.match(/data-segment="done"[^>]*class="([^"]*)"/)![1]).toMatch(/\bmin-w-0\b/)
    expect(merged.match(/data-segment="running"[^>]*class="([^"]*)"/)![1]).toMatch(/\bmin-w-px\b/)
  })
})

describe('ProgressStrip without segments', () => {
  it('renders the legacy continuous fill with a percent aria-valuetext', () => {
    const html = render({ value: 2, max: 4 })
    expect(html).toContain('aria-valuetext="50%"')
    expect(html).toContain('style="width:50%"')
    expect(html).toContain('bg-foreground')
    expect(html).not.toContain('data-segment')
  })

  it('keeps the warning and error fill colours', () => {
    expect(render({ state: 'warning' })).toContain('bg-severity-warning')
    expect(render({ state: 'error' })).toContain('bg-severity-error')
  })

  it('thin_draws_a_3px_borderless_bar_with_the_same_progressbar_values', () => {
    // Mutation: ignore `thin`, or keep the 8px bordered track.
    const html = render({ thin: true, value: 26, max: 29, label: '26 of 29 complete', valueText: '26 of 29 complete' })
    const bar = html.match(/<div role="progressbar"[^>]*class="([^"]*)"/)![1]!
    expect(bar).toMatch(/\bh-\[3px\]/)
    expect(bar).not.toMatch(/\bh-2\b/)
    expect(bar).not.toMatch(/\bborder\b/)
    expect(html).toContain('aria-valuenow="26"')
    expect(html).toContain('aria-valuemax="29"')
    expect(html).toContain('aria-valuetext="26 of 29 complete"')
    expect(html).toContain('26 of 29 complete')
  })

  it('the_default_bar_stays_8px_with_its_border', () => {
    const bar = render({ value: 1, max: 4 }).match(/<div role="progressbar"[^>]*class="([^"]*)"/)![1]!
    expect(bar).toMatch(/\bh-2\b/)
    expect(bar).toMatch(/\bborder\b/)
    expect(bar).not.toContain('h-[3px]')
  })
})

describe('nextAnnouncement', () => {
  it('announces the done text once, on the below-max to max change', () => {
    const first = nextAnnouncement(true, false, 'All stages done', '')
    expect(first).toBe('All stages done')
    expect(nextAnnouncement(true, true, 'All stages done', first)).toBe(first)
  })

  it('stays silent for a bar that first renders full, and clears when it drops below max', () => {
    expect(nextAnnouncement(true, true, 'All stages done', '')).toBe('')
    expect(nextAnnouncement(false, true, 'All stages done', 'All stages done')).toBe('')
  })

  it('announces nothing without done text', () => {
    expect(nextAnnouncement(true, false, undefined, '')).toBe('')
  })
})
