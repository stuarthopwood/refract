// The repo has no jsdom: the panel's groups are rendered to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } }
vi.mock('@/state', () => ({
  useSettingsStore: (select: (s: unknown) => unknown) => select({ settings: { transcriptDisplay: { thinking: true, tools: true } } }),
  useSyntaxTheme: () => 'github-dark',
  useSessionsStore: (select: (s: unknown) => unknown) => select({ sessions: [{ id: 's1', repositoryId: 'repo-1' }] }),
  useRepositoriesStore: (select: (s: unknown) => unknown) => select({ repositories: [REPOSITORY] }),
  usePinnedPanelsStore: { getState: () => ({}) }
}))
import { TooltipProvider } from '@/components/ui/tooltip'
import type { AgentsGroup } from '../../../shared/ipc'
import { AgentDetailSummary, AgentsGroupSection, AgentsStatusLine } from './SubagentPanelTree'
import { buildGroupRows } from './subagentPanelRows'
import { selectScenarioFromSummaries } from './viewModel'
import { subagentSummary } from './viewModel/testFixtures'

const noop = () => undefined

function group(subagents: AgentsGroup['subagents'], overrides: Partial<AgentsGroup> = {}): AgentsGroup {
  return { sessionId: 's1', name: 'Fix login', status: 'working', subagents, ...overrides }
}

function render(subagents: AgentsGroup['subagents'], { collapsed = false, selectedKey = null, ...overrides }: { collapsed?: boolean; selectedKey?: string | null } & Partial<AgentsGroup> = {}) {
  const [rows] = buildGroupRows([group(subagents, overrides)])
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(AgentsGroupSection, { group: rows!, collapsed, selectedKey, rowRef: noop, onSelect: noop, onToggle: noop })))
}

const MIXED = [
  subagentSummary({ nameOrTask: 'Alpha', toolCallId: 'c1', specIndex: 0, id: 'a', status: 'running' }),
  subagentSummary({ nameOrTask: 'Beta', toolCallId: 'c1', specIndex: 1, id: 'b', status: 'failed' }),
  subagentSummary({ nameOrTask: 'Gamma', toolCallId: 'c2', specIndex: 0, id: 'g' }),
  subagentSummary({ nameOrTask: 'Delta', toolCallId: 'c2', specIndex: 1, id: 'd' })
]

/** The markup's text content, as a screen reader would join it. */
const textOf = (html: string): string => {
  let text = html
  for (let prev = ''; prev !== text; ) {
    prev = text
    text = text.replace(/<[^>]*>/g, '')
  }
  return text
}

describe('AgentsGroupSection', () => {
  it('anchors the group by Session id for a later scroll-to', () => {
    expect(render(MIXED)).toContain('data-agents-group="s1"')
  })

  it('shows the Session name and running count on a header button that announces its state', () => {
    const html = render(MIXED)
    expect(html).toContain('Fix login')
    expect(html).toContain('1 running')
    expect(html).toMatch(/<button[^>]*aria-expanded="true"/)
    expect(render(MIXED, { collapsed: true })).toMatch(/<button[^>]*aria-expanded="false"/)
  })

  it('folds successful finishes into one line and keeps the running and failed rows', () => {
    const html = render(MIXED)
    expect(html).toContain('2 finished')
    expect(html).not.toContain('Gamma')
    expect(html).toContain('Alpha')
    expect(html).toContain('Beta')
    expect(html).toContain('Failed')
  })

  it('gives each agent row an icon and a text status', () => {
    const html = render(MIXED)
    expect(html).toContain('Running')
    expect(html.match(/<svg/g)!.length).toBeGreaterThanOrEqual(3)
  })

  it('marks only the selected row current', () => {
    const html = render(MIXED, { selectedKey: 's1|c1:1' })
    expect(html.match(/aria-current="true"/g)).toHaveLength(1)
  })

  it('labels a detached job Background, set apart from its name', () => {
    const html = render([subagentSummary({ nameOrTask: 'Bg', id: 'bg', status: 'running', background: true })])
    expect(html).toMatch(/>Background</)
    expect(textOf(html)).toContain('Bg Background')
  })

  it('leads a persona row with its display name and muted title, still followed by the Background marker', () => {
    const persona = { displayName: 'Priya Shah', title: 'Test lead' }
    const html = render([subagentSummary({ nameOrTask: 'Flake2668', id: 'p', status: 'running', background: true, persona, ompId: 'Flake2668' })])
    expect(html).toMatch(/text-muted-foreground[^>]*>, Test lead</)
    expect(textOf(html)).toContain('Priya Shah, Test lead Background')
    expect(textOf(html)).not.toContain('Flake2668')
  })

  // #1864, FR-258: the group header and each agent row are one button, so a reference in them is a non-focusable span.
  it('shows a reference in the Session name or an agent name without adding a button or tab stop', () => {
    // Mutation: drop `nested` (a button inside the row button), or render the name as a plain string.
    const plain = render([subagentSummary({ nameOrTask: 'Fix the bug', id: 'a', status: 'running' })], { name: 'Fix the bug' })
    const html = render([subagentSummary({ nameOrTask: 'Fix #12', id: 'a', status: 'running' })], { name: 'Port #7' })
    expect(html).toContain('<span class="sr-only">#</span>7')
    expect(html).toContain('<span class="sr-only">#</span>12')
    expect(html).not.toMatch(/<a[ >]|tabindex/i)
    expect(html.match(/<button/g)).toHaveLength(plain.match(/<button/g)!.length)
  })

  it('closes the list of a closed group but keeps the header', () => {
    const html = render(MIXED, { collapsed: true })
    expect(html).toMatch(/<button[^>]*data-state="closed"/)
    expect(html).not.toContain('<ul')
    expect(html).not.toContain('Alpha')
    expect(render(MIXED)).toMatch(/<ul[^>]*data-state="open"/)
  })

  it('keeps a space before the repository name in the accessible text', () => {
    const html = render(MIXED, { repositoryName: 'acme/web' })
    expect(textOf(html)).toContain('Fix login acme/web')
  })

  it('is not a named region landmark', () => {
    const html = render(MIXED)
    expect(html).not.toContain('aria-labelledby')
    expect(html).not.toContain('<section')
  })

  it('tells the levels apart by tint, not by a border of its own', () => {
    const html = render(MIXED)
    expect(html).toMatch(/<div[^>]*data-agents-group="s1"[^>]*class="[^"]*bg-surface-subtle/)
    expect(html).toContain('bg-surface-1')
    expect(html).not.toMatch(/border-(divider|border|strong)/)
  })

  it('gives the header and every agent row, selected or not, the same inset padding', () => {
    const html = render(MIXED, { selectedKey: 's1|c1:0' })
    // A quoted class value can hold a ">" (`has-[>svg]`), so the tag is matched with quotes kept whole.
    const buttons = html.match(/<button(?:[^>"]|"[^"]*")*>/g) ?? []
    // The button variants carry `aria-expanded:` and `aria-[current=true]:` classes, so only the attributes are matched.
    const header = buttons.find((tag) => /\saria-expanded="/.test(tag))
    const selectedRow = buttons.find((tag) => /\saria-current="true"/.test(tag))
    const otherRow = buttons.find((tag) => !/\saria-expanded="/.test(tag) && !/\saria-current="/.test(tag))
    for (const button of [header, selectedRow, otherRow]) {
      expect(button).toMatch(/class="[^"]*\bpx-2\b[^"]*"/)
      expect(button).toMatch(/class="[^"]*\bpy-1\b[^"]*"/)
    }
  })

  it('keeps a group boundary in forced-colors mode, where tints disappear', () => {
    expect(render(MIXED)).toMatch(/<div[^>]*data-agents-group="s1"[^>]*class="[^"]*forced-colors:border\b/)
  })

  it('truncates a long name inside the row instead of scrolling sideways, with no title attribute', () => {
    const long = `feature/${'x'.repeat(120)}`
    const html = render([subagentSummary({ nameOrTask: long, id: 'l', status: 'running' })], { name: long })
    expect(html).toContain(long)
    expect(html).toMatch(/class="[^"]*\btruncate\b/)
    expect(html).not.toContain('title=')
    expect(html).not.toContain('overflow-x-auto')
  })
})

describe('AgentsStatusLine', () => {
  it('is a polite live region with the running total', () => {
    const html = renderToStaticMarkup(createElement(AgentsStatusLine, { totalRunning: 3 }))
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('3 agents running')
  })

  it('shows the empty-state text when nothing runs', () => {
    expect(renderToStaticMarkup(createElement(AgentsStatusLine, { totalRunning: 0 }))).toContain('No agents running')
  })

  it('is the heading focus recovery lands on after a prune', () => {
    expect(renderToStaticMarkup(createElement(AgentsStatusLine, { totalRunning: 1 }))).toContain('data-panel-heading')
  })
})

describe('AgentDetailSummary', () => {
  const [stage] = selectScenarioFromSummaries([subagentSummary({ nameOrTask: 'Alpha', id: 'a' })]).stages
  const detailed = { ...stage!.agents[0]!, whatItDid: 'Found 3 issues', filesTouched: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts'] }

  it('lists every file and the whole outcome, with no "+N" fold', () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(AgentDetailSummary, { agent: detailed })))
    expect(html).toContain('Found 3 issues')
    expect(html).toContain('f.ts')
    expect(html).not.toContain('<button')
  })

  it('makes a link in the outcome followable', () => {
    const linked = { ...detailed, whatItDid: 'Fixed in [the PR](https://x.test/pr)' }
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(AgentDetailSummary, { agent: linked })))
    expect(html).toMatch(/<a[^>]*href="https:\/\/x\.test\/pr"/)
  })

  it('renders nothing for an agent with neither outcome nor files', () => {
    expect(renderToStaticMarkup(createElement(AgentDetailSummary, { agent: { ...detailed, whatItDid: undefined, filesTouched: undefined } }))).toBe('')
  })
})
