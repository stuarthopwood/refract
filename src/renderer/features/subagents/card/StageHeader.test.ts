// The repo has no jsdom: the header is rendered to a static string and the markup is asserted on.
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
// CollapsedLine imports the renderer state barrel, which needs a browser `window`.
vi.mock('@/state', () => ({ useSettingsStore: (select: (s: unknown) => unknown) => select({ settings: {} }) }))
import type * as TooltipModule from '@/components/ui/tooltip'
// Radix renders tooltip content in a portal that is empty on the server, so the content is inlined to read its text.
vi.mock('@/components/ui/tooltip', async (importActual) => ({
  ...(await importActual<typeof TooltipModule>()),
  TooltipContent: ({ children }: { children: ReactNode }) => createElement('span', { 'data-slot': 'tooltip-content' }, children)
}))
import { TooltipProvider } from '@/components/ui/tooltip'
import { selectScenarioFromSummaries } from '../viewModel'
import { fromTranscript } from '../viewModel/fromTranscript'
import type { StageItem } from '../viewModel/types'
import { subagentItem, subagentSummary } from '../viewModel/testFixtures'
import { StageHeader, outcomeIsClamped } from './StageHeader'
import { stageSegmentLabels } from './SubagentsCardHeader'
import { stageAccessibleName } from './stageRowModel'

const [stage] = selectScenarioFromSummaries([subagentSummary({ nameOrTask: 'Solo', toolCallId: 'c1', specIndex: 0, id: 'a', taskSummary: 'Fixed the flaky test' })]).stages

function render(props: { expanded?: boolean; columnFocusable?: boolean; fullOutcome?: boolean }): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(StageHeader, { stage: stage!, expanded: false, trailing: null, ...props })))
}

describe('StageHeader', () => {
  describe('given a focusable text column', () => {
    it('is a labelled group, so the outcome is never read without its Stage', () => {
      expect(render({ columnFocusable: true })).toMatch(/<div[^>]*tabindex="0"[^>]*role="group"[^>]*aria-label="Stage 1/)
    })

    it('is neither a tab stop nor a group otherwise', () => {
      const html = render({})
      expect(html).not.toContain('tabindex')
      expect(html).not.toContain('role="group"')
    })
  })

  describe('given the three-column row (#2318, FR-175)', () => {
    it('lays the glyph, the text and the duration out on grid-cols-[16px_1fr_auto]', () => {
      expect(render({})).toContain('grid-cols-[16px_1fr_auto]')
    })

    it('keeps a settled Stage title in the foreground colour: green is only on the tick', () => {
      const html = render({})
      expect(html).toMatch(/<span class="min-w-0 truncate text-readout text-chat-foreground">/)
      expect(html.match(/text-severity-success/g)).toHaveLength(1)
    })

    it('shows a single agent as a chip whatever its name, so a late title cannot add or remove it', () => {
      expect(render({})).toContain('data-agent-chip')
    })

    it('lets the duration column shrink to its text, so the title keeps the free width instead of truncating beside spare space (#2318)', () => {
      // Mutation: put the reserved `min-w-[6ch]` back on the duration column; the title then truncates ("Me...") with room to spare.
      const html = render({})
      expect(html).toMatch(/<span data-slot="row-duration"[^>]*class="[^"]*\bmin-w-0\b/)
      expect(html).not.toContain('min-w-[6ch]')
    })
  })

  describe('outcomeIsClamped', () => {
    it('clamps only a collapsed Stage nobody asked to read in full', () => {
      expect(outcomeIsClamped(false, false)).toBe(true)
      expect(outcomeIsClamped(true, false)).toBe(false)
      expect(outcomeIsClamped(false, true)).toBe(false)
    })

    it('draws the outcome without truncate once the full text is asked for', () => {
      expect(render({})).toMatch(/data-stage-outcome[^>]*>\s*<div[^>]*\[&amp;_p\]:truncate/)
      expect(render({ fullOutcome: true })).not.toMatch(/data-stage-outcome[^>]*>\s*<div[^>]*\[&amp;_p\]:truncate/)
    })
  })
})

describe('one Stage title on every surface (FR-841)', () => {
  const contextLine = 'Repo C:\\Repos\\x\\worktrees\\lane-1'
  const stageOf = (stageTitle?: string) => {
    const items = [
      subagentItem({ name: 'GateA', id: 'a', context: `${contextLine}\nShared brief`, stageTitle }),
      subagentItem({ name: 'GateB', id: 'b', specIndex: 1, context: `${contextLine}\nShared brief`, stageTitle })
    ]
    return fromTranscript(items, []).stages[0]!
  }
  const headerOf = (title: StageItem) => {
    let speech = ''
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(StageHeader, {
          stage: title,
          expanded: false,
          trailing: null,
          renderTitle: (parts) => {
            speech = parts.speechLabel
            return parts.content
          }
        })
      )
    )
    return { html, speech }
  }

  it('shows the same title in the header, its spoken name, the accessible name and the progress segment, and never the context line', () => {
    // Mutation: read the context's first line (or the `rawLabel`) for any one surface.
    const stage = stageOf('Audit both gates')
    const { html, speech } = headerOf(stage)
    expect(html).toContain('Audit both gates')
    expect(html).toMatch(/data-slot="tooltip-content"[^>]*><span class="font-medium">Stage 1 \u00b7 Audit both gates<\/span>/)
    expect(speech).toBe('Stage 1, Audit both gates')
    expect(stageAccessibleName(stage)).toMatch(/^Stage 1, Audit both gates, /)
    expect(stageSegmentLabels([stage])[0]).toMatch(/^Stage 1 \u00b7 Audit both gates \u00b7 /)
    for (const surface of [html, speech, stageAccessibleName(stage), stageSegmentLabels([stage])[0]!]) expect(surface).not.toContain('worktrees')
  })

  it('falls back to the agent names on every surface when there is no title', () => {
    const stage = stageOf()
    const { html, speech } = headerOf(stage)
    expect(html).toContain('GateA, GateB')
    expect(speech).toBe('Stage 1, GateA, GateB')
    expect(stageSegmentLabels([stage])[0]).toMatch(/^Stage 1 \u00b7 GateA, GateB \u00b7 /)
  })

  it('changes only the heading text when a title arrives, adding no live region and no tab stop', () => {
    const before = headerOf(stageOf()).html
    const after = headerOf(stageOf('Audit both gates')).html
    expect(after.replaceAll('Audit both gates', 'GateA, GateB')).toBe(before)
    expect(after).not.toContain('aria-live')
    expect(after).not.toContain('tabindex')
  })
})
