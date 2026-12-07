// The repo has no jsdom: the Stage row is rendered to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
// Importing the real state barrel needs `window`, and a server render reads zustand's INITIAL state (never a later `setState`),
// so the toggle store is a plain selector over mutable state here.
const toggles = vi.hoisted(() => ({ bySession: {} as Record<string, Record<string, boolean>> }))
const readout = vi.hoisted(() => ({ subagents: [] as { id: string; toolCallId: string; specIndex: number }[] }))
vi.mock('@/state', () => {
  const entry = { subagents: [] }
  const settings = { transcriptDisplay: { thinking: true, tools: true } }
  return {
    EMPTY_READOUT_ENTRY: entry,
    useReadoutStore: (select: (s: unknown) => unknown) => select({ bySession: { s1: { subagents: readout.subagents } } }),
    useSettingsStore: (select: (s: unknown) => unknown) => select({ settings }),
    useSyntaxTheme: () => 'github-dark',
    useStageToggleStore: (select: (s: unknown) => unknown) => select({ bySession: toggles.bySession, setManualOpen: () => undefined })
  }
})
vi.mock('../right-pane/hosted-panel-actions', () => ({ openHostedPanel: vi.fn() }))
import { TooltipProvider } from '@/components/ui/tooltip'
import type { SubagentSummary } from '../../../shared/model'
import type { TranscriptSubagentItem } from '../subagents/viewModel/runs'
import { subagentItem, subagentSummary } from '../subagents/viewModel/testFixtures'
import { panelStageToggleId } from '../subagents/subagentPanelRows'
import { OPEN_IN_SUBAGENTS_LABEL } from './SubagentRow'
import { ChainStageLine, shouldMoveFocusToChevron, stageOpensByDefault } from './ChainStageLine'
import { stageToggleRowId } from './toolToggleRowId'
import { groupSubagentStages, isStageGroup, type StageGroup } from './groupSubagentStages'

const setManualOpen = (sessionId: string, rowId: string, open: boolean) => {
  toggles.bySession = { ...toggles.bySession, [sessionId]: { ...toggles.bySession[sessionId], [rowId]: open } }
}

function stageOf(items: TranscriptSubagentItem[], summaries: SubagentSummary[] = []): StageGroup {
  const group = groupSubagentStages(items, summaries).find(isStageGroup)
  if (!group) throw new Error('no stage group')
  return group
}

function render(stage: StageGroup, sessionId: string | null = null): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ChainStageLine, { stage, sessionId })))
}

const SOLO = () => stageOf([subagentItem({ name: 'Solo', result: 'Fixed the flaky test\nmore detail' })])
const GATE = () =>
  stageOf([
    subagentItem({ name: 'GateA', specIndex: 0, result: 'Passed' }),
    subagentItem({ name: 'GateB', specIndex: 1, result: 'Passed' })
  ])
const RUNNING_GATE = () =>
  stageOf([
    subagentItem({ name: 'GateA', specIndex: 0, status: 'running' }),
    subagentItem({ name: 'GateB', specIndex: 1, status: 'running' })
  ])

beforeEach(() => {
  toggles.bySession = {}
  readout.subagents = []
})

describe('ChainStageLine', () => {
  describe('given a one-agent Stage', () => {
    const html = render(SOLO())

    it('shows the clean title and the persistent one-line outcome', () => {
      expect(html).toContain('Stage 1')
      expect(html).toMatch(/data-stage-outcome[^>]*>[\s\S]*?<p[^>]*>Fixed the flaky test<\/p>/)
    })

    it('shows no agent chip when the name only repeats the Stage title, and no parallel badge', () => {
      expect(html).not.toContain('data-agent-chip')
      expect(html).not.toContain('data-parallel-badge')
    })
  })

  describe('given a parallel Stage', () => {
    const html = render(RUNNING_GATE())

    it('shows the bare-count parallel badge with a screen-reader name and no inline chip', () => {
      expect(html).toContain('data-parallel-badge')
      expect(html).toContain('2 agents in parallel')
      expect(html).not.toContain('data-agent-chip')
    })

    it('stacks the expanded agents in one column inside a card-width container', () => {
      // Mutation: bring back the two-column viewport grid for parallel agents.
      expect(html).toContain('@container')
      expect(html).not.toContain('grid-cols-2')
    })
  })

  describe('given each agent in the Stage list', () => {
    it('renders it as a divider row, not a box in a box', () => {
      // Mutation: give the agent row its own surface and border again.
      const html = render(RUNNING_GATE())
      expect(html).not.toMatch(/rounded-lg border border-divider bg-surface-1/)
      expect(html).not.toContain('bg-surface-subtle')
      expect(html).toContain('GateA')
      expect(html).toContain('GateB')
    })
  })
})

// A late-arriving Stage title must change only the heading text: never add or remove a button, a tab stop or the body row (the chip is a non-focusable span, so FR-176 may hide it).
describe('ChainStageLine structure when the Stage title arrives late', () => {
  const persona = { displayName: 'Priya Shah', title: 'Test lead' }
  const visibleText = (html: string) => html.replace(/<[^>]*>/g, ' ')
  const FOCUSABLE = /<[a-z0-9]+\b[^>]*(?:tabindex="0"|\bhref=)[^>]*>|<button\b[^>]*>/g
  // Ordered focusables by tag and aria-label, with the Stage heading text masked since it changes by design.
  const tabOrder = (html: string) =>
    (html.match(FOCUSABLE) ?? []).map(tag => {
      const label = /aria-label="([^"]*)"/.exec(tag)?.[1] ?? ''
      return `${/^<([a-z0-9]+)/.exec(tag)?.[1]}|${label.replace(/^(Stage \d+), .*?(, 1 done| agents)$/, '$1, <heading>$2')}`
    })
  const solo = (stageTitle: string | undefined, summaries: SubagentSummary[]) => {
    const stage = stageOf([subagentItem({ name: 'Solo', result: 'Fixed the flaky test', stageTitle })], summaries)
    setManualOpen('s1', stageToggleRowId(stage.id), true)
    return render(stage, 's1')
  }

  describe.each([
    ['a bare agent (no role, no files, no persona, settled)', [] as SubagentSummary[]],
    ['an agent with a persona', [subagentSummary({ nameOrTask: 'Solo', id: 'call1:Solo', persona })]]
  ])('given %s', (_label, summaries) => {
    // Mutation: add or remove a button, tab stop or body row when the Stage title arrives.
    it('keeps the same tab order and body row, and only the heading text differs', () => {
      readout.subagents = [{ id: 'sa1', toolCallId: 'call1', specIndex: 0 }]
      const untitled = solo(undefined, summaries)
      const titled = solo('Fix the flaky test', summaries)
      expect(tabOrder(titled)).toEqual(tabOrder(untitled))
      expect(tabOrder(titled).length).toBeGreaterThan(0)
      expect(titled.includes('border-l-2')).toBe(untitled.includes('border-l-2'))
      expect(titled).toContain('Fix the flaky test')
      expect(untitled).not.toContain('Fix the flaky test')
    })
  })

  it('draws the persona body row, as its own button, whether or not the title has arrived', () => {
    readout.subagents = [{ id: 'sa1', toolCallId: 'call1', specIndex: 0 }]
    const summaries = [subagentSummary({ nameOrTask: 'Solo', id: 'call1:Solo', persona })]
    for (const stageTitle of [undefined, 'Fix the flaky test']) {
      const html = solo(stageTitle, summaries)
      expect(html).toContain('border-l-2')
      expect(html).toContain('aria-label="Priya Shah, Test lead, Finished, open in Subagents panel"')
    }
  })

  it('draws the neutral Open in Subagents row for a bare agent, as its own button, whether or not the title has arrived', () => {
    readout.subagents = [{ id: 'sa1', toolCallId: 'call1', specIndex: 0 }]
    for (const stageTitle of [undefined, 'Fix the flaky test']) {
      const html = solo(stageTitle, [])
      expect(html).toContain('border-l-2')
      expect(html).toContain('aria-label="Solo, Finished, open in Subagents panel"')
      expect(visibleText(html)).toContain(OPEN_IN_SUBAGENTS_LABEL)
    }
  })

  it('draws no body row for any agent without a live panel entry, so nothing opens', () => {
    readout.subagents = []
    for (const stageTitle of [undefined, 'Fix the flaky test']) expect(solo(stageTitle, [])).not.toContain('border-l-2')
  })

  it('shows the persona name once, with the neutral label under it, for a persona with no role', () => {
    readout.subagents = [{ id: 'sa1', toolCallId: 'call1', specIndex: 0 }]
    const text = visibleText(solo(undefined, [subagentSummary({ nameOrTask: 'Solo', id: 'call1:Solo', persona })]))
    expect(text.split(persona.displayName)).toHaveLength(2)
    expect(text).toContain(OPEN_IN_SUBAGENTS_LABEL)
  })

  it('shows the agent role, not the neutral label, when the agent has one', () => {
    readout.subagents = [{ id: 'sa1', toolCallId: 'call1', specIndex: 0 }]
    const text = visibleText(solo(undefined, [subagentSummary({ nameOrTask: 'Solo', id: 'call1:Solo', role: 'Flake fixer' })]))
    expect(text).toContain('Flake fixer')
    expect(text).not.toContain(OPEN_IN_SUBAGENTS_LABEL)
  })
})

describe('ChainStageLine open state (FR-149)', () => {
  describe('given a settled Stage', () => {
    it('collapses it, hiding the agents but keeping the header, chip and badge, with no "N done" subline (#2318, FR-176)', () => {
      const collapsed = render(GATE())
      expect(collapsed).toContain('data-parallel-badge')
      expect(collapsed).not.toContain('data-stage-outcome')
      expect(collapsed).not.toContain('<ol')
      expect(render(SOLO())).not.toContain('<ol')
    })

    it('truncates the outcome to one line while collapsed', () => {
      expect(render(SOLO())).toMatch(/data-stage-outcome[^>]*>\s*<div[^>]*\[&amp;_p\]:truncate/)
    })

    it('stays open once the developer opened it, and wraps the outcome in full', () => {
      const stage = SOLO()
      setManualOpen('s1', stageToggleRowId(stage.id), true)
      const html = render(stage, 's1')
      expect(html).toContain('<ol')
      expect(html).not.toMatch(/data-stage-outcome[^>]*>\s*<div[^>]*\[&amp;_p\]:truncate/)
      expect(html).toMatch(/data-stage-outcome[^>]*>[\s\S]*?<p[^>]*>Fixed the flaky test<\/p>/)
    })
  })

  describe('given a settled Stage with a failed agent (FR-215)', () => {
    const FAILED_GATE = () =>
      stageOf([subagentItem({ name: 'GateA', specIndex: 0, result: 'Passed' }), subagentItem({ name: 'GateB', specIndex: 1, status: 'error', result: 'Boom' })])

    it('stays open on its own so the failure is not hidden', () => {
      // Mutation: open only while running.
      expect(render(FAILED_GATE())).toContain('<ol')
      expect(render(FAILED_GATE())).toMatch(/<button[^>]*aria-expanded="true"/)
    })

    it('lets the developer collapse it, and that choice wins', () => {
      // Mutation: ignore the sticky manual choice for a failed Stage.
      const stage = FAILED_GATE()
      setManualOpen('s1', stageToggleRowId(stage.id), false)
      expect(render(stage, 's1')).not.toContain('<ol')
    })

    it('still collapses a Stage whose agents all succeeded', () => {
      expect(render(GATE())).not.toContain('<ol')
    })
  })

  describe('stageOpensByDefault', () => {
    const none = { failed: 0, cancelled: 0, exited: 0 }

    it('opens for running and for every non-success terminal count, not for a clean settle', () => {
      expect(stageOpensByDefault('running', none)).toBe(true)
      expect(stageOpensByDefault('finished', none)).toBe(false)
      expect(stageOpensByDefault('failed', { ...none, failed: 1 })).toBe(true)
      expect(stageOpensByDefault('finished', { ...none, cancelled: 1 })).toBe(true)
      expect(stageOpensByDefault('finished', { ...none, exited: 1 })).toBe(true)
    })
  })

  describe('given a running Stage', () => {
    it('opens it on its own, with no developer toggle', () => {
      expect(render(RUNNING_GATE())).toContain('<ol')
    })

    it('stays collapsed once the developer collapsed it', () => {
      const stage = RUNNING_GATE()
      setManualOpen('s1', stageToggleRowId(stage.id), false)
      expect(render(stage, 's1')).not.toContain('<ol')
    })

    it('keeps a toggle in one Session from reaching the same Stage in another', () => {
      const stage = RUNNING_GATE()
      setManualOpen('s1', stageToggleRowId(stage.id), false)
      expect(render(stage, 's2')).toContain('<ol')
    })
  })

  describe('given the Stage header chevron', () => {
    it('is a button with aria-expanded reflecting the open state', () => {
      expect(render(RUNNING_GATE())).toMatch(/<button[^>]*aria-expanded="true"[^>]*aria-label="Stage 1[^"]* agents"/)
      expect(render(GATE())).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-label="Stage 1[^"]* agents"/)
    })

    it('has no roving tabindex', () => {
      expect(render(RUNNING_GATE())).not.toContain('tabindex="-1"')
    })
  })

  describe('given an automatic expand or collapse', () => {
    it('is not announced as a log addition, and the running outcome line never speaks', () => {
      expect(render(RUNNING_GATE())).toMatch(/<div role="group"[^>]*aria-live="off"[^>]*data-status="running"/)
    })
  })

  describe('given focus inside a Stage that auto-collapses', () => {
    it('hands it to the chevron only on an expanded-to-collapsed change with focus in the content', () => {
      expect(shouldMoveFocusToChevron(true, false, true)).toBe(true)
      expect(shouldMoveFocusToChevron(true, false, false)).toBe(false)
      expect(shouldMoveFocusToChevron(false, false, true)).toBe(false)
      expect(shouldMoveFocusToChevron(true, true, true)).toBe(false)
      expect(shouldMoveFocusToChevron(false, true, true)).toBe(false)
    })
  })
})

describe('ChainStageLine reduced motion (FR-149 e)', () => {
  it('turns the running spinner and the chevron turn static', () => {
    const html = render(RUNNING_GATE())
    expect(html).toContain('motion-reduce:animate-none')
    expect(html).toContain('motion-reduce:transition-none')
  })
})

describe('given a running Stage', () => {
  const running = stageOf([subagentItem({ name: 'Solo', status: 'running' })])

  it('tints the header with the working-state tint token and draws no coloured border', () => {
    const html = render(running)
    expect(html).toContain('bg-state-working-tint')
    expect(html).not.toMatch(/border-l-(state|severity)/)
    expect(html).toContain('data-status="running"')
  })

  it('does not tint a settled Stage', () => {
    expect(render(SOLO())).not.toContain('bg-state-working-tint')
  })
})

describe('Stage toggle keys (FR-150 d)', () => {
  it('keeps the card and the panel on separate keys', () => {
    const stage = GATE()
    expect(stageToggleRowId(stage.id)).toBe(`card:${stage.id}`)
    expect(panelStageToggleId(stage.id)).toBe(`panel:${stage.id}`)
  })

  it('leaves a settled card collapsed when only the panel opened that Stage', () => {
    const stage = GATE()
    setManualOpen('s1', panelStageToggleId(stage.id), true)
    expect(render(stage, 's1')).not.toContain('<ol')
  })

  it('leaves the panel key untouched when the card opens that Stage', () => {
    const stage = GATE()
    setManualOpen('s1', stageToggleRowId(stage.id), true)
    expect(toggles.bySession.s1?.[panelStageToggleId(stage.id)]).toBeUndefined()
    expect(render(stage, 's1')).toContain('<ol')
  })
})
