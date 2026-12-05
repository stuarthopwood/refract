// The repo has no jsdom, so the card is rendered to a static string. Each test names the mutation that fails it.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { SubagentSummary } from '../../../shared/model'
import { assistantText, subagentItem, subagentSummary } from '../subagents/viewModel/testFixtures'
import { groupSubagentStages, isStageGroup, type StageGroup } from './groupSubagentStages'
import { SubagentChainRow } from './SubagentChainRow'

// A server render reads zustand's INITIAL state, never a later `setState`, so the stores are plain selectors over mutable state.
const toggles = vi.hoisted(() => ({ bySession: {} as Record<string, Record<string, boolean>> }))
const readout = vi.hoisted(() => ({ subagents: [] as { id: string; toolCallId: string; specIndex: number }[] }))
const openHostedPanel = vi.hoisted(() => vi.fn())
// Wraps the real `IconButton` to capture each `onClick` by its label: the repo has no jsdom, so a click cannot be dispatched.
const iconButtons = vi.hoisted(() => new Map<string, (event: { currentTarget: unknown }) => void>())
vi.mock('@/components/IconButton', async (importOriginal) => {
  // The hoisted factory cannot see the file's static imports, so `createElement` comes from a dynamic import.
  const original = await importOriginal<{ IconButton: (props: { label: string; onClick?: unknown }) => unknown }>()
  const { createElement: h } = await import('react')
  return {
    ...original,
    IconButton: (props: { label: string; onClick?: (event: { currentTarget: unknown }) => void }) => {
      if (props.onClick) iconButtons.set(props.label, props.onClick)
      return h(original.IconButton as never, props)
    }
  }
})
vi.mock('@/state', () => ({
  EMPTY_READOUT_ENTRY: { subagents: [] },
  useReadoutStore: (select: (state: { bySession: object }) => unknown) => select({ bySession: { s1: { subagents: readout.subagents } } }),
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: { transcriptDisplay: { toolCalls: false } } }),
  useSyntaxTheme: () => 'github-dark',
  useStageToggleStore: (select: (state: object) => unknown) => select({ bySession: toggles.bySession, setManualOpen: () => undefined })
}))
vi.mock('../right-pane/hosted-panel-actions', () => ({ openHostedPanel }))

function stagesFor(statuses: SubagentSummary['status'][], goals: (string | undefined)[] = []): StageGroup[] {
  const items = statuses.flatMap((status, index) => [
    assistantText(`t${index}`),
    subagentItem({ name: `A${index}`, id: `call${index}:A${index}`, toolCallId: `call${index}`, messageId: `m${index}`, status: status === 'running' ? 'running' : 'done' })
  ])
  const summaries = statuses.map((status, index) =>
    subagentSummary({ nameOrTask: `A${index}`, id: `call${index}:A${index}`, toolCallId: `call${index}`, status, ...(goals[index] ? { overallGoal: goals[index] } : {}) })
  )
  return groupSubagentStages(items, summaries).filter(isStageGroup)
}

const render = (stages: StageGroup[], sessionId: string | null = null) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SubagentChainRow, { stages, sessionId })))

/** The developer opened the whole card by hand (its key is `chain:<first Stage id>`). */
const openCardByHand = (stages: StageGroup[], open: boolean) => {
  toggles.bySession = { s1: { [`chain:${stages[0]!.id}`]: open } }
}

describe('SubagentChainRow header', () => {
  it('renders nothing with no Stages', () => {
    // Mutation: drop the `stages.length < 1` early return.
    expect(render([])).toBe('')
  })

  it('reads "N stages, M agents" from the view-model and drops the "0 running" part once settled', () => {
    // Mutation: build the stats from local counts again, or stop filtering the zero part.
    const html = render(stagesFor(['finished', 'finished']))
    expect(html).toContain('2 stages, 2 agents')
    expect(html).not.toContain('0 running')
  })

  it('shows a segmented bar whose value text counts the done Stages', () => {
    // Mutation: count running Stages as done, or drop the segments.
    const html = render(stagesFor(['finished', 'running']))
    expect(html).toContain('aria-valuetext="1 of 2 stages done"')
    expect(html.match(/data-segment=/g)).toHaveLength(2)
  })

  it('leaves no Goal strip when no Stage carries a goal', () => {
    // Mutation: render the strip with an empty or derived goal.
    expect(render(stagesFor(['finished', 'finished']))).not.toContain('data-slot="goal-strip"')
  })
})

describe('SubagentChainRow goal strip', () => {
  it('shows the synthesised goal under the header when a Stage carries one', () => {
    // Mutation: drop the GoalStrip or stop feeding it the view-model's overallGoal.
    const html = render(stagesFor(['finished', 'finished'], ['Ship the card']))
    expect(html).toContain('data-slot="goal-strip"')
    expect(html).toContain('Ship the card')
  })
})

const stageChevrons = (html: string): string[] =>
  (html.match(/<button[^>]*aria-label="Stage \d[^"]* agents"[^>]*>/g) ?? []).map((tag) => /aria-expanded="(true|false)"/.exec(tag)?.[1] ?? 'missing')
const cardTrigger = (html: string): string | undefined => (html.match(/<button[^>]*>/g) ?? []).find((tag) => tag.includes('2 stages'))

beforeEach(() => {
  toggles.bySession = {}
  readout.subagents = []
  iconButtons.clear()
  openHostedPanel.mockClear()
})

describe('SubagentChainRow Stage open state (FR-149)', () => {
  it('opens every running Stage when two run at once', () => {
    // Mutation: open only the first running Stage, or latch one open flag for the whole card.
    expect(stageChevrons(render(stagesFor(['running', 'running'])))).toEqual(['true', 'true'])
  })

  it('collapses only the Stage that settled and keeps the running one open', () => {
    // Mutation: derive each Stage's open state from the card's overall status.
    expect(stageChevrons(render(stagesFor(['finished', 'running'])))).toEqual(['false', 'true'])
  })

  it('shows every settled Stage collapsed when the developer opens a settled card', () => {
    // Mutation: latch a Stage open after it ran (the default hook mode).
    const stages = stagesFor(['finished', 'finished'])
    openCardByHand(stages, true)
    expect(stageChevrons(render(stages, 's1'))).toEqual(['false', 'false'])
  })

  it('keeps the card collapsed under the developer\'s own choice even while a Stage runs', () => {
    // Mutation: let the running state override the whole-card manual toggle.
    const stages = stagesFor(['running', 'running'])
    openCardByHand(stages, false)
    const html = render(stages, 's1')
    expect(stageChevrons(html)).toEqual([])
    expect(cardTrigger(html)).toContain('aria-expanded="false"')
  })

  it('gives the card its own disclosure button with aria-expanded, apart from the Stage chevrons', () => {
    // Mutation: drop aria-expanded from the card trigger or fold it into a Stage chevron.
    expect(cardTrigger(render(stagesFor(['running', 'running'])))).toContain('aria-expanded="true"')
  })
})

describe('SubagentChainRow, a single-Stage turn (#2668)', () => {
  const visibleText = (html: string): string => html.replace(/<[^>]*>/g, ' ')

  it('renders the same card as a longer chain, with the card header and no inline Stage row', () => {
    // Mutation: gate the card on two Stages again, or draw a one-Stage turn as a bare Stage row.
    const html = render(stagesFor(['finished']))
    expect(html).toContain('1 stage, 1 agent')
    expect(html).toContain('data-segment="done"')
    expect(html).toContain('aria-valuetext="1 of 1 stage done"')
  })

  it('shows no "N done" rollup beside a Stage title', () => {
    // Mutation: render the rollup beside the title again.
    expect(visibleText(render(stagesFor(['finished'])))).not.toMatch(/\d+ done/)
  })

  it('has one "Show subagents panel" link, in the header, not one per Stage', () => {
    // Mutation: put a panel link on every Stage line again.
    const html = render(stagesFor(['running', 'running']), 's1')
    expect(html.match(/aria-label="Show subagents panel"/g)).toHaveLength(1)
  })

  it('prints a failed solo Stage reason once (#2318)', () => {
    // Mutation: bring back the red failure paragraph under the expanded solo Stage.
    const reason = 'Boom: the fixture sweep failed hard.'
    const items = [subagentItem({ name: 'Solo', id: 'c1:Solo', toolCallId: 'c1', status: 'error', result: reason })]
    const summaries = [subagentSummary({ nameOrTask: 'Solo', id: 'c1:Solo', toolCallId: 'c1', status: 'failed' })]
    const group = groupSubagentStages(items, summaries).find(isStageGroup)!
    expect(visibleText(render([group], 's1')).split('failed hard').length - 1).toBe(1)
  })
})

describe('SubagentChainRow Show buttons in a multi-agent Stage (#1774, FR-213)', () => {
  const multiAgentStage = (): StageGroup => {
    const items = [
      subagentItem({ name: 'Alpha', id: 'c1:Alpha', toolCallId: 'c1', specIndex: 0, status: 'running' }),
      subagentItem({ name: 'Beta', id: 'c1:Beta', toolCallId: 'c1', specIndex: 1, status: 'running' })
    ]
    return groupSubagentStages(items, []).find(isStageGroup)!
  }
  const open = () => render([multiAgentStage()], 's1')
  const click = (label: string, opener: object) => iconButtons.get(label)!({ currentTarget: opener })

  it('opens the panel on the clicked agent with its own ids, once its registry entry is live', () => {
    // Mutation: pass the first agent's ids for every Show button, or drop selectSubagentId.
    readout.subagents = [
      { id: 'reg-alpha', toolCallId: 'c1', specIndex: 0 },
      { id: 'reg-beta', toolCallId: 'c1', specIndex: 1 }
    ]
    open()
    const opener = { tagName: 'BUTTON' }
    click('Show Beta in Subagents panel', opener)
    expect(openHostedPanel).toHaveBeenLastCalledWith('subagents', 's1', { selectSubagentId: 'reg-beta', selectSubagentKey: 'c1:1', opener })
    click('Show Alpha in Subagents panel', opener)
    expect(openHostedPanel).toHaveBeenLastCalledWith('subagents', 's1', { selectSubagentId: 'reg-alpha', selectSubagentKey: 'c1:0', opener })
    expect(openHostedPanel).toHaveBeenCalledTimes(2)
  })

  it('passes only the agent key before a live registry entry exists, and the button is still there', () => {
    // Mutation: hide Show without a registry match, or send an undefined/empty selectSubagentId.
    const html = open()
    expect(html).toContain('aria-label="Show Alpha in Subagents panel"')
    expect(html).toContain('aria-label="Show Beta in Subagents panel"')
    const opener = { tagName: 'BUTTON' }
    click('Show Beta in Subagents panel', opener)
    expect(openHostedPanel).toHaveBeenCalledTimes(1)
    const [panel, sessionId, options] = openHostedPanel.mock.calls[0]!
    expect([panel, sessionId]).toEqual(['subagents', 's1'])
    expect(options).toEqual({ selectSubagentKey: 'c1:1', opener })
    expect(Object.keys(options)).not.toContain('selectSubagentId')
  })
})

describe('SubagentChainRow fold (#2668)', () => {
  it('folds the old all-done Stages of a long chain into one named, collapsed button and keeps the newest', () => {
    // Mutation: stop folding, or render the folded Stages open.
    const stages = stagesFor(Array.from({ length: 12 }, () => 'finished'))
    openCardByHand(stages, true)
    const html = render(stages, 's1')
    expect(html).toMatch(/<button(?![^>]*aria-label)[^>]*aria-expanded="false"[^>]*>(?:(?!<\/button>)[\s\S])*7 earlier stages done/)
    expect(html).toContain('aria-controls=')
    expect(html.match(/aria-label="Stage \d[^"]* agents"/g)).toHaveLength(5)
  })
})
