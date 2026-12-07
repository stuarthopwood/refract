// The repo has no jsdom: components are rendered to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

// The real store needs `window`: mock it for ShimmerText (via CollapsedLine) and Markdown's code blocks.
const openHostedPanel = vi.hoisted(() => vi.fn())
const readout = vi.hoisted(() => ({ subagents: [] as { id: string; toolCallId: string; specIndex: number }[] }))
vi.mock('@/state', () => ({
  EMPTY_READOUT_ENTRY: { subagents: [] },
  useReadoutStore: (select: (s: { bySession: Record<string, { subagents: unknown[] }> }) => unknown) => select({ bySession: { s1: { subagents: readout.subagents } } }),
  useSettingsStore: (select: (s: { settings: object }) => unknown) => select({ settings: {} }),
  useSessionsStore: (select: (s: { sessions: object[] }) => unknown) => select({ sessions: [{ id: 's1', repositoryId: 'repo-1' }] }),
  useRepositoriesStore: (select: (s: { repositories: object[] }) => unknown) => select({ repositories: [{ id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } }] }),
  usePinnedPanelsStore: { getState: () => ({}) }
}))
vi.mock('../right-pane/hosted-panel-actions', () => ({ openHostedPanel }))
// Wraps the real `ListCardButton` to capture the `onClick` the sub-card hands it: the repo has no jsdom, so a click cannot be dispatched.
const listCard = vi.hoisted(() => ({ onClick: null as null | ((event: { currentTarget: unknown }) => void) }))
vi.mock('@/components/ListCardButton', async (importOriginal) => {
  // Same reason as the Markdown mock below: the hoisted factory cannot see the file's static imports.
  const original = await importOriginal<{ ListCardButton: (props: ListCardButtonProps) => ReactElement }>()
  const { createElement: h } = await import('react')
  return {
    ...original,
    ListCardButton: (props: ListCardButtonProps) => {
      listCard.onClick = props.onClick as unknown as typeof listCard.onClick
      return h(original.ListCardButton as never, props)
    }
  }
})
// `Markdown` echoes its props so the card tests can assert it is the renderer used, with the options the card needs.
vi.mock('./Markdown', async () => {
  // vi.mock is hoisted above the file's imports, so the factory cannot see `createElement`; a dynamic import is the vitest-sanctioned way.
  const { createElement: h } = await import('react')
  return {
    CodeBlock: ({ embedded }: { embedded?: boolean }) => h('i', { 'data-code': embedded ? 'embedded' : 'bordered' }),
    inferOutputBlock: (text: string) => ({ code: text, lang: text.startsWith('{') ? 'json' : null }),
    Markdown: ({ text, inert, embedded, className }: { text: string; inert?: boolean; embedded?: boolean; className?: string }) =>
      h('span', { 'data-md': '', 'data-inert': String(inert), 'data-embedded': String(embedded), className }, text)
  }
})

import type { ReactElement } from 'react'
import type { ListCardButtonProps } from '@/components/ListCardButton'
import type { TranscriptItem } from '../../../shared/model'
import type { SubAgentItem } from '../subagents/viewModel'
import { OPEN_IN_SUBAGENTS_LABEL, SubagentCardBody, SubagentCardButton, flatBodyHasContent, subagentCardButtonName } from './SubagentRow'

type SubagentItem = Extract<TranscriptItem, { kind: 'subagent' }>

// A name drawn through `PersonaName` opens a tooltip, which needs the app's provider.
const renderToStaticMarkup = (element: ReactElement) => renderMarkup(createElement(TooltipProvider, null, element))

const ITEM: SubagentItem = { kind: 'subagent', id: 'i1', toolCallId: 't1', specIndex: 0, name: 'GateA11y', task: 'Check it', status: 'done', messageId: 'm1' }

function agent(overrides: Partial<SubAgentItem> = {}): SubAgentItem {
  return { id: 'GateA11y', key: 't1:0', toolCallId: 't1', specIndex: 0, name: 'GateA11y', displayName: 'GateA11y', status: 'finished', ...overrides }
}

const render = (a: SubAgentItem, flat = false) => renderToStaticMarkup(createElement(SubagentCardBody, { agent: a, flat }))

const manySteps = [
  ...Array.from({ length: 4 }, (_, i) => ({ label: `done ${i}`, status: 'done' as const })),
  { label: 'running now', status: 'running' as const },
  ...Array.from({ length: 5 }, (_, i) => ({ label: `todo ${i}`, status: 'pending' as const }))
]

describe('SubagentCardBody (#1928, FR-148)', () => {
  it('shows name, role, the two-line-clamped outcome with its full text in the title, and the duration', () => {
    const html = render(agent({ role: 'Accessibility Gate', whatItDid: 'Flagged 1 minor badge contrast issue', duration: '3m 12s' }))
    expect(html).toContain('GateA11y')
    expect(html).toContain('Accessibility Gate')
    expect(html).toMatch(/<div title="Flagged 1 minor badge contrast issue" class="text-sm[^"]*">/)
    expect(html).toContain('[&amp;_p]:line-clamp-2')
    expect(html).toContain('3m 12s')
  })

  it('shows a persona as the display name with its title in muted text, and the plain name otherwise', () => {
    const persona = render(agent({ displayName: 'Priya Shah', title: 'Test lead', ompId: 'GateA11y' }))
    expect(persona).toContain('Priya Shah')
    expect(persona).toMatch(/text-muted-foreground[^>]*>, Test lead</)
    expect(persona).not.toContain('font-mono')
    expect(render(agent())).not.toContain(', Test lead')
  })

  it('shows the causal badge and the Files touched group on one row', () => {
    const html = render(agent({ triggeredBy: 'GateA11y757m', filesTouched: ['src/a.ts'] }))
    expect(html).toContain('fixes issue from GateA11y757m')
    expect(html).toContain('aria-label="Files touched"')
    expect(html.indexOf('fixes issue from')).toBeLessThan(html.indexOf('Files touched'))
    expect(html).toMatch(/fixes issue from GateA11y757m<\/span><\/span><div role="group"/)
  })

  it('shows four file chips and a "+N" button with aria-expanded', () => {
    const html = render(agent({ filesTouched: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts'] }))
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('+2')
    expect(html).not.toContain('>e.ts<')
  })

  it('shows the heartbeat and a capped sub-step list while running, with folds', () => {
    const html = render(agent({ status: 'running', liveDetail: 'On scenario (f) [6/6]', subSteps: manySteps }))
    expect(html).toContain('On scenario (f) [6/6]')
    expect(html).toContain('running now')
    expect(html).toContain('>1 done<')
    expect(html).toContain('>+3 queued<')
    expect(html).not.toContain('border-state-working-border')
    expect(html).not.toContain('aria-live')
  })

  it('draws the running spinner and heartbeat dot in accent-text, the contrast-checked tone, never state-working (#2318, FR-179)', () => {
    const html = render(agent({ status: 'running', liveDetail: 'On it', subSteps: [{ label: 'step', status: 'running' }] }))
    expect(html).toContain('bg-accent-text')
    expect(html).toContain('text-accent-text')
    expect(html).not.toContain('state-working')
  })

  it('hides the heartbeat and sub-steps once the agent is no longer running', () => {
    const html = render(agent({ status: 'finished', liveDetail: 'stale', subSteps: manySteps }))
    expect(html).not.toContain('stale')
    expect(html).not.toContain('Sub-steps')
  })

  it('leaves no empty row or divider for an agent with none of the optional fields', () => {
    const html = render(agent({ status: 'running' }))
    expect(html).not.toMatch(/<p[ >]/)
    expect(html).not.toContain('Files touched')
    expect(html).not.toContain('border-t border-divider')
    expect(html).not.toContain('flex min-w-0 flex-wrap items-center gap-1"')
  })

  // #1864, FR-253/FR-258: the sub-card button holds the body, so its references are non-focusable spans; the panel's row is a div and links them.
  it('links a reference in the role in the panel row, and keeps it a non-focusable span inside the sub-card button', () => {
    // Mutation: render the role as a string, or drop `nested` for the button case.
    const a = agent({ role: 'Fix #12', whatItDid: 'Done' })
    const link = renderToStaticMarkup(createElement(SubagentCardBody, { agent: a, sessionId: 's1' }))
    const inButton = renderToStaticMarkup(createElement(SubagentCardBody, { agent: a, sessionId: 's1', interactive: false }))
    expect(link).toMatch(/<button[^>]*>(?:(?!<\/button>).)*<span class="sr-only">#<\/span>12<\/span><\/button>/)
    expect(inButton).toContain('<span class="sr-only">#</span>12')
    expect(inButton).not.toMatch(/<button|<a[ >]|tabindex/i)
  })

  it('omits an empty file list and a blank trigger rather than rendering an empty row', () => {
    const html = render(agent({ filesTouched: [], triggeredBy: ' ' }))
    expect(html).not.toContain('Files touched')
    expect(html).not.toContain('fixes issue from')
  })

  it('draws no card shape of its own (the button or the panel row owns it) and never the bare 3:1 control border (#2318, rule 1 and 7)', () => {
    const html = render(agent({ status: 'running', role: 'Gate', whatItDid: 'Done' }))
    const tokens = [...html.matchAll(/class="([^"]*)"/g)].flatMap((match) => match[1]!.split(' '))
    expect(tokens).not.toContain('bg-surface-1')
    expect(tokens).not.toContain('border')
    expect(tokens).not.toContain('border-border')
    expect(tokens).not.toContain('bg-surface-subtle')
  })

  it('renders the outcome through the shared Markdown, inert and embedded (#2242)', () => {
    const html = render(agent({ whatItDid: 'Fixed **two** defects' }))
    expect(html).toContain('data-md')
    expect(html).toContain('data-inert="true"')
    expect(html).toContain('data-embedded="true"')
  })
})

describe('SubagentCardBody flat (#2318, FR-176)', () => {
  it('is a left guide line with the role only: no name, status, outcome or border box', () => {
    const html = render(agent({ role: 'Accessibility Gate', whatItDid: 'Flagged one defect', duration: '2m' }), true)
    expect(html).toContain('border-l-2 border-divider')
    expect(html).toContain('Accessibility Gate')
    for (const gone of ['GateA11y', 'Flagged one defect', '2m', 'bg-surface-1']) expect(html).not.toContain(gone)
  })

  it('leads with the persona and its title when a flat agent has no role and a fallback label', () => {
    const html = renderToStaticMarkup(createElement(SubagentCardBody, { agent: agent({ displayName: 'Priya Shah', title: 'Test lead' }), flat: true, fallbackLabel: 'Priya Shah' }))
    expect(html).toContain('Priya Shah')
    expect(html).toContain(', Test lead')
  })

  it('shows no heartbeat for a running agent (the Stage header carries its live focus) and no divider above its sub-steps', () => {
    const html = render(agent({ status: 'running', liveDetail: 'On scenario (f)', subSteps: [{ label: 'running now', status: 'running' }] }), true)
    expect(html).not.toContain('On scenario (f)')
    expect(html).toContain('running now')
    expect(html).not.toContain('border-t')
  })

  describe('with nothing to draw under the Stage header (#2318)', () => {
    // Mutation: draw the guide line whenever the body is flat, even with no role, provenance or sub-steps.
    it('draws no guide line, and no button, when the agent has no role, provenance, live sub-steps or live panel entry', () => {
      const bare = agent({ whatItDid: 'Swept clean' })
      expect(render(bare, true)).toBe('')
      readout.subagents = []
      expect(renderToStaticMarkup(createElement(SubagentCardButton, { item: ITEM, agent: bare, sessionId: 's1', flat: true }))).toBe('')
    })

    it('still draws it for a role, a provenance row, live sub-steps, or a fallback label', () => {
      expect(flatBodyHasContent(agent({ role: 'Gate' }))).toBe(true)
      expect(flatBodyHasContent(agent({ filesTouched: ['a.ts'] }))).toBe(true)
      expect(flatBodyHasContent(agent({ status: 'running', subSteps: [{ label: 'step', status: 'running' }] }))).toBe(true)
      expect(flatBodyHasContent(agent(), 'GateA11y')).toBe(true)
      expect(flatBodyHasContent(agent({ status: 'finished', subSteps: [{ label: 'step', status: 'done' }] }))).toBe(false)
      expect(render(agent({ role: 'Gate' }), true)).toContain('border-l-2 border-divider')
    })
  })
})

describe('SubagentCardButton (#2318, FR-178)', () => {
  const button = (a: SubAgentItem = agent(), sessionId: string | null = 's1') =>
    renderToStaticMarkup(createElement(SubagentCardButton, { item: ITEM, agent: a, sessionId }))

  it('is one native button named "<agent>, <status>, open in Subagents panel" with no button inside it', () => {
    readout.subagents = [{ id: 'sa1', toolCallId: 't1', specIndex: 0 }]
    const html = button(agent({ filesTouched: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts'] }))
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('type="button"')
    expect(html).toContain('aria-label="GateA11y, Finished, open in Subagents panel"')
    expect(subagentCardButtonName(agent({ displayName: 'Priya Shah', title: 'Test lead', status: 'running' }))).toBe('Priya Shah, Test lead, Running, open in Subagents panel')
    expect(subagentCardButtonName(agent({ status: 'running' }))).toBe('GateA11y, Running, open in Subagents panel')
    expect(html).toContain('focus-visible:outline-ring')
  })

  it('renders a plain block, not a dead button, when the agent has no panel entry yet', () => {
    readout.subagents = []
    expect(button()).not.toContain('<button')
  })

  it('opens the panel on that agent with the button itself as the opener (what Enter, Space and click all run)', () => {
    readout.subagents = [{ id: 'sa1', toolCallId: 't1', specIndex: 0 }]
    button()
    const opener = { tagName: 'BUTTON' } as unknown as HTMLElement
    openHostedPanel.mockClear()
    listCard.onClick!({ currentTarget: opener })
    expect(openHostedPanel).toHaveBeenCalledTimes(1)
    expect(openHostedPanel).toHaveBeenCalledWith('subagents', 's1', { selectSubagentId: 'sa1', selectSubagentKey: 't1:0', opener })
    expect(openHostedPanel.mock.calls[0]![2].opener).not.toBeNull()
  })

  it('is the unboxed divided row: a block button with no surface or edge of its own, and only phrasing content inside it', () => {
    readout.subagents = [{ id: 'sa1', toolCallId: 't1', specIndex: 0 }]
    const html = button(agent({ role: 'Gate', whatItDid: 'Flagged **one** [defect](https://x.test)', status: 'running', liveDetail: 'live', subSteps: [{ label: 'step', status: 'running' }] }))
    const shell = html.slice(0, html.indexOf('<button'))
    expect(shell).not.toContain('bg-surface-1')
    expect(shell).not.toContain('border-divider')
    const inside = html.slice(html.indexOf('<button'), html.indexOf('</button>'))
    expect(inside).toMatch(/^<button[^>]*class="[^"]*\bblock\b/)
    expect(inside).not.toMatch(/<(p|ul|ol|li|a)[ >]/)
    expect(inside).toContain('Flagged one defect')
  })

  it('points aria-describedby at the outcome text, and leaves it off when there is none', () => {
    readout.subagents = [{ id: 'sa1', toolCallId: 't1', specIndex: 0 }]
    const html = button(agent({ whatItDid: 'Flagged one defect' }))
    const id = html.match(/aria-describedby="([^"]+)"/)![1]!
    expect(html).toMatch(new RegExp(`<span id="${id}"[^>]*>Flagged one defect</span>`))
    expect(button(agent())).not.toContain('aria-describedby')
  })

  it('names the flat single-agent button too, and draws no card fill for it', () => {
    readout.subagents = [{ id: 'sa1', toolCallId: 't1', specIndex: 0 }]
    const html = renderToStaticMarkup(createElement(SubagentCardButton, { item: ITEM, agent: agent({ role: 'Gate' }), sessionId: 's1', flat: true }))
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('aria-label="GateA11y, Finished, open in Subagents panel"')
    expect(html).not.toContain('bg-surface-1')
    expect(html).toContain('border-l-2 border-divider')
  })

  // The row exists whenever the agent has a live match, whatever the personas setting or Stage title; its first line is the role, else the neutral label.
  describe('flat body row for a solo Stage', () => {
    const flatButton = (a: SubAgentItem) => renderToStaticMarkup(createElement(SubagentCardButton, { item: ITEM, agent: a, sessionId: 's1', flat: true }))
    const visible = (html: string) => html.replace(/<[^>]*>/g, '')

    // Mutation: key the fallback label on the title or the persona again, so a bare agent loses its button.
    it('keeps the button and shows the neutral label for an agent with no role and no persona', () => {
      readout.subagents = [{ id: 'sa1', toolCallId: 't1', specIndex: 0 }]
      const html = flatButton(agent())
      expect(html.match(/<button/g)).toHaveLength(1)
      expect(visible(html)).toBe(OPEN_IN_SUBAGENTS_LABEL)
    })

    it('shows the neutral label, not the persona name again, for a persona with no role', () => {
      readout.subagents = [{ id: 'sa1', toolCallId: 't1', specIndex: 0 }]
      const html = flatButton(agent({ displayName: 'Priya Shah', title: 'Test lead' }))
      expect(visible(html)).toBe(OPEN_IN_SUBAGENTS_LABEL)
      expect(visible(html)).not.toContain('Priya Shah')
    })

    it('shows the role, not the neutral label, when the agent has one', () => {
      readout.subagents = [{ id: 'sa1', toolCallId: 't1', specIndex: 0 }]
      const html = flatButton(agent({ role: 'Accessibility Gate' }))
      expect(visible(html)).toBe('Accessibility Gate')
      expect(html).not.toContain(OPEN_IN_SUBAGENTS_LABEL)
    })

    it('draws the neutral label as plain text, not a session reference', () => {
      readout.subagents = [{ id: 'sa1', toolCallId: 't1', specIndex: 0 }]
      expect(flatButton(agent())).toContain(`<span class="block min-w-0 truncate text-xs text-muted-foreground">${OPEN_IN_SUBAGENTS_LABEL}</span>`)
    })
  })
})
