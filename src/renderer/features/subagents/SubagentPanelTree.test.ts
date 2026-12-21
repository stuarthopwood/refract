// The repo has no jsdom: the panel's groups are rendered to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as TruncatedTextModule from '@/components/TruncatedText'
import type * as HoverFocusTooltipModule from '@/components/HoverFocusTooltip'

// The keyboard-focus wiring is only visible in the props the row hands its children, so the two shared components are wrapped
// to record them while still rendering for real, and the focus hooks are driven from here (a static render never focuses anything).
const stub = vi.hoisted(() => ({
  rowFocused: false,
  glyphFocused: false,
  reportNameOpen: () => undefined,
  glyphs: [] as { tooltip: string; focused: boolean; className?: string }[],
  names: [] as { onFocusOpenChange?: unknown; tooltipFooter?: string }[]
}))
vi.mock('@/components/TruncatedText', async (importOriginal) => {
  const actual = await importOriginal<typeof TruncatedTextModule>()
  return {
    ...actual,
    useFocusVisibleWithin: () => ({ focused: stub.rowFocused, focusProps: {} }),
    useFocusTooltipOwner: () => ({ onNameFocusOpenChange: stub.reportNameOpen, glyphFocused: stub.glyphFocused }),
    TruncatedText: (props: Parameters<typeof actual.TruncatedText>[0]) => {
      if (props.onFocusOpenChange) stub.names.push(props)
      return actual.TruncatedText(props)
    }
  }
})
vi.mock('@/components/HoverFocusTooltip', async (importOriginal) => {
  const actual = await importOriginal<typeof HoverFocusTooltipModule>()
  return {
    ...actual,
    HoverFocusTooltip: (props: Parameters<typeof actual.HoverFocusTooltip>[0]) => {
      stub.glyphs.push(props)
      return actual.HoverFocusTooltip(props)
    }
  }
})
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
import { markupText } from '../settings/markupText'
import { buildGroupRows } from './subagentPanelRows'
import { selectScenarioFromSummaries } from './viewModel'
import { subagentSummary } from './viewModel/testFixtures'

const BACKGROUND_TEXT = 'Runs in the background (async task)'

beforeEach(() => {
  stub.rowFocused = false
  stub.glyphFocused = false
  stub.glyphs.length = 0
  stub.names.length = 0
})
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
const textOf = markupText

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

  it('marks a detached job with a hidden icon and an sr-only ", background", not the word Background', () => {
    const html = render([subagentSummary({ nameOrTask: 'Bg', id: 'bg', status: 'running', background: true })])
    expect(html).not.toMatch(/>Background</)
    expect(html).toMatch(/<span class="sr-only">, background<\/span>/)
    expect(html).toMatch(/<span aria-hidden="true"[^>]*><svg[^>]*lucide-layers/)
    expect(textOf(html)).toContain(', background')
    expect(render([subagentSummary({ nameOrTask: 'Fg', id: 'fg', status: 'running' })])).not.toContain('lucide-layers')
  })

  it('drops the visible Running word but keeps it for a screen reader, and keeps Failed visible at ordinary widths', () => {
    const running = render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running' })])
    expect(running).toMatch(/<span class="[^"]*\bsr-only\b[^"]*">Running<\/span>/)
    expect(running).not.toContain('@max-[25.25rem]:sr-only')
    expect(render([subagentSummary({ nameOrTask: 'Bad', id: 'b', status: 'failed' })])).toMatch(/<span class="shrink-0 whitespace-nowrap @max-\[25\.25rem\]:sr-only">Failed<\/span>/)
  })

  // At 280 px the glyph shape plus the screen-reader word carry the state, which leaves the name its share of the row.
  it.each([['failed', 'Failed'], ['parked', 'Parked']] as const)('hides the visible %s word below a 420 px pane but keeps it for a screen reader', (status, word) => {
    const html = render([subagentSummary({ nameOrTask: 'Row', id: 'w', status })])
    expect(html).toMatch(new RegExp(`<span class="[^"]*@max-\\[25\\.25rem\\]:sr-only[^"]*">${word}</span>`))
    expect(textOf(html)).toContain(word)
  })

  // At 280 px "59m 59s" left the title 59.5% of the line (R2 needs 65%), so below the breakpoint the label drops its seconds, and from one hour its minutes (#3012).
  // At 420 px "123h 39m" left it 62.9%, so from 10 hours the wide label drops its minutes too.
  describe('elapsed label', () => {
    const WIDE_CLASS = /<span aria-hidden="true" class="shrink-0 tabular-nums text-muted-foreground @max-\[25\.25rem\]:hidden"/
    const slow = () => render([subagentSummary({ nameOrTask: 'Slow', id: 'slow', status: 'failed', durationMs: 3_544_000 })])

    it('draws the full form and the compact form, both hidden from assistive tech, one shown per width', () => {
      const html = slow()
      expect(html).toMatch(/<span aria-hidden="true" class="shrink-0 tabular-nums text-muted-foreground @max-\[25\.25rem\]:hidden">59m 4s<\/span>/)
      expect(html).toMatch(/<span aria-hidden="true" class="hidden shrink-0 tabular-nums text-muted-foreground @max-\[25\.25rem\]:inline"[^>]*data-slot="tooltip-trigger">59m<\/span>/)
    })

    it('gives a screen reader the full label exactly once, between the name and ", background"', () => {
      const html = render([subagentSummary({ nameOrTask: 'Slow', id: 'slow', status: 'failed', durationMs: 3_544_000, background: true })])
      expect(html.match(/<span class="sr-only">59m 4s<\/span>/g)).toHaveLength(1)
      const button = (html.match(/<button(?:[^>"]|"[^"]*")*>.*?<\/button>/g) ?? []).find((tag) => !/\saria-expanded="/.test(tag))!
      const visible = button.replace(/<span aria-hidden="true"(?:[^>"]|"[^"]*")*>(?:(?!<\/span>).)*<\/span>/g, '')
      expect(textOf(visible)).toMatch(/Slow.*59m 4s, background/)
      expect(textOf(visible).match(/59m/g)).toHaveLength(1)
    })

    it('hands both clipped forms the full label as a tooltip that row focus never opens', () => {
      stub.rowFocused = true
      stub.glyphFocused = true
      render([subagentSummary({ nameOrTask: 'Slow', id: 'slow', status: 'failed', durationMs: 359_940_000 })])
      expect(stub.glyphs).toEqual([
        expect.objectContaining({ tooltip: '99h 59m', focused: false }),
        expect.objectContaining({ tooltip: '99h 59m', focused: false })
      ])
      expect(stub.glyphs[0]!.className).toContain('@max-[25.25rem]:hidden')
      expect(stub.glyphs[1]!.className).toContain('@max-[25.25rem]:inline')
    })

    it('draws 10 hours or more as hours only in the wide form, with the full label for a screen reader once', () => {
      const html = render([subagentSummary({ nameOrTask: 'Slow', id: 'slow', status: 'failed', durationMs: 445_140_000 })])
      expect(html).toMatch(/<span aria-hidden="true" class="shrink-0 tabular-nums text-muted-foreground @max-\[25\.25rem\]:hidden"[^>]*data-slot="tooltip-trigger">123h<\/span>/)
      expect(html).toMatch(/<span aria-hidden="true" class="hidden shrink-0 tabular-nums text-muted-foreground @max-\[25\.25rem\]:inline"[^>]*data-slot="tooltip-trigger">123h<\/span>/)
      expect(html.match(/<span class="sr-only">123h 39m<\/span>/g)).toHaveLength(1)
    })

    it('keeps 9h 59m in the wide form without a wide tooltip, since it is already the full label', () => {
      const html = render([subagentSummary({ nameOrTask: 'Slow', id: 'slow', status: 'failed', durationMs: 35_940_000 })])
      expect(html).toMatch(new RegExp(`${WIDE_CLASS.source}>9h 59m</span>`))
      expect(stub.glyphs).toEqual([expect.objectContaining({ tooltip: '9h 59m', focused: false })])
      expect(stub.glyphs[0]!.className).toContain('@max-[25.25rem]:inline')
      expect(html.match(/<span class="sr-only">9h 59m<\/span>/g)).toHaveLength(1)
    })

    it('adds no tooltip where the compact and wide forms already are the full label', () => {
      const html = render([subagentSummary({ nameOrTask: 'Quick', id: 'quick', status: 'failed', durationMs: 4_000 })])
      expect(stub.glyphs).toHaveLength(0)
      expect(html.match(/<span class="sr-only">4s<\/span>/g)).toHaveLength(1)
    })
  })

  it('leads a persona row with its display name and a title that hides below a 420 px pane', () => {
    const persona = { displayName: 'Priya Shah', title: 'Test lead' }
    const html = render([subagentSummary({ nameOrTask: 'Flake2668', id: 'p', status: 'running', background: true, persona, ompId: 'Flake2668' })])
    expect(html).toMatch(/text-muted-foreground @max-\[25\.25rem\]:hidden[^>]*>, Test lead</)
    expect(textOf(html)).toContain('Priya Shah, Test lead')
    expect(textOf(html)).not.toContain('Flake2668')
  })

  describe('background glyph tooltip wiring', () => {
    const persona = { displayName: 'Priya Shah', title: 'Test lead' }
    const background = (extra: Partial<Parameters<typeof subagentSummary>[0]> = {}) => render([subagentSummary({ nameOrTask: 'Bg', id: 'bg', status: 'running', background: true, ...extra })])
    // A running row's elapsed label can carry a tooltip of its own, so these tests look only at the background glyph's.
    const glyphs = () => stub.glyphs.filter((glyph) => glyph.tooltip === BACKGROUND_TEXT)

    it('puts the one background tooltip text on each glyph placement of a background row, and no glyph tooltip on a foreground row', () => {
      background()
      expect(glyphs()).toHaveLength(2)
      stub.glyphs.length = 0
      render([subagentSummary({ nameOrTask: 'Fg', id: 'fg', status: 'running' })])
      expect(glyphs()).toHaveLength(0)
    })

    it('hands the glyph the owner-derived focus, not the row focus, so the name tooltip can keep it closed', () => {
      stub.rowFocused = true
      stub.glyphFocused = false
      background()
      expect(glyphs().map((glyph) => glyph.focused)).toEqual([false, false])
      stub.glyphs.length = 0
      stub.glyphFocused = true
      background()
      expect(glyphs().map((glyph) => glyph.focused)).toEqual([true, true])
    })

    it.each([['a plain name', {}], ['a persona name', { persona, ompId: 'Flake2668' }]])('wires %s to report its focus tooltip to the owner and to carry the background footer', (_label, extra) => {
      background(extra)
      expect(stub.names).toHaveLength(1)
      expect(stub.names[0]!.onFocusOpenChange).toBe(stub.reportNameOpen)
      expect(stub.names[0]!.tooltipFooter).toBe(BACKGROUND_TEXT)
    })

    it('gives a foreground row no footer, since nothing about it needs saying', () => {
      render([subagentSummary({ nameOrTask: 'Fg', id: 'fg', status: 'running', persona, ompId: 'Flake2668' })])
      expect(stub.names[0]!.tooltipFooter).toBeUndefined()
    })
  })

  describe('working-on line', () => {
    const steps = [{ tool: 'read', target: 'a.ts', endMs: 5 }, { tool: 'grep', intent: 'Searching the repo' }]
    const line = (html: string) => /<span id="[^"]*" aria-hidden="true"[^>]*>(.*?)<\/span><\/button>/.exec(html)?.[1] ?? null

    it('shows the live step of a running agent, described by the row and out of its name', () => {
      const html = render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running', recentSteps: steps })])
      expect(line(html)).toContain('Searching the repo')
      expect(html).toMatch(/<button[^>]*aria-describedby="([^"]+)"/)
      const id = /<button[^>]*aria-describedby="([^"]+)"/.exec(html)![1]
      expect(html).toContain(`<span id="${id}" aria-hidden="true"`)
    })

    it('shows Starting… for a running agent with no step yet', () => {
      expect(line(render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running' })]))).toContain('Starting…')
    })

    // Successful finishes fold into one "N finished" line, so a finished agent never has a row of its own to carry line 2.
    it('folds a finished agent into the count line, so its outcome never gets a line 2', () => {
      const html = render([subagentSummary({ nameOrTask: 'Done', id: 'd', status: 'finished', cardSummary: 'Fixed the login bug' }), subagentSummary({ nameOrTask: 'Quiet', id: 'q', status: 'finished', specIndex: 1 }), subagentSummary({ nameOrTask: 'Bad', id: 'b', status: 'failed', specIndex: 2, recentSteps: steps })])
      expect(html).toContain('2 finished')
      expect(html).not.toContain('Fixed the login bug')
      expect(html).not.toContain('Done')
      expect(html.match(/aria-describedby="/g)).toHaveLength(1)
      expect(line(html)).toContain('Searching the repo')
    })

    it('shows a failed agent its last step in the error colour, and no line without steps', () => {
      const failed = render([subagentSummary({ nameOrTask: 'Bad', id: 'b', status: 'failed', recentSteps: steps })])
      expect(failed).toMatch(/<span class="[^"]*text-severity-error[^"]*">Searching the repo<\/span>/)
      const bare = render([subagentSummary({ nameOrTask: 'Bad', id: 'b', status: 'failed' })])
      expect(line(bare)).toBeNull()
      expect(bare).not.toContain('aria-describedby')
    })

    it('colours only the step of a failed row, not its title or role lead, and hides the separator from a screen reader', () => {
      const html = render([subagentSummary({ nameOrTask: 'Bad', id: 'b', status: 'failed', recentSteps: steps, role: 'builder' })])
      const container = /<span id="[^"]*" aria-hidden="true" class="([^"]*)"/.exec(html)![1]!
      expect(container).toContain('text-muted-foreground')
      expect(container).not.toContain('text-severity-error')
      expect(html).toMatch(/<span class="hidden max-w-\[40%\][^"]*">builder<\/span>/)
      expect(html).toMatch(/<span aria-hidden="true" class="[^"]*">\s·\s<\/span>/)
    })

    it('keeps the persona title on line 1 in a narrow pane when the row has no line 2', () => {
      const persona = { displayName: 'Priya Shah', title: 'Test lead' }
      const parked = render([subagentSummary({ nameOrTask: 'Park', id: 'p', status: 'parked', recentSteps: steps, persona })])
      expect(parked).toContain(', Test lead')
      expect(parked).not.toContain('@max-[25.25rem]:hidden')
      const bare = render([subagentSummary({ nameOrTask: 'Bad', id: 'b', status: 'failed', persona })])
      expect(bare).not.toContain('@max-[25.25rem]:hidden')
    })

    it('shows nothing for a parked agent', () => {
      expect(render([subagentSummary({ nameOrTask: 'Park', id: 'p', status: 'parked', recentSteps: steps })])).not.toContain('aria-describedby')
    })

    it.each(['cancelled', 'exited'] as const)('shows nothing for a %s agent', (status) => {
      expect(render([subagentSummary({ nameOrTask: 'Gone', id: 'g', status, recentSteps: steps })])).not.toContain('aria-describedby')
    })

    it('names a running background row by its name, ", background" and a screen-reader-only Running, never by line 2', () => {
      const html = render([subagentSummary({ nameOrTask: 'Bg', id: 'bg', status: 'running', background: true, recentSteps: steps })])
      const button = [...html.matchAll(/<button(?:[^>"]|"[^"]*")*>.*?<\/button>/g)].map((match) => match[0]).find((tag) => tag.includes('aria-describedby'))!
      const hidden = /<span id="[^"]*" aria-hidden="true".*?<\/span><\/button>/.exec(button)![0]
      const name = textOf(button.replace(hidden, '</button>'))
      expect(name).toContain('Bg')
      expect(name).toContain(', background')
      expect(name).toContain('Running')
      expect(name).not.toContain('Searching the repo')
      expect(textOf(button.replace(/<span class="[^"]*\bsr-only\b[^"]*">[^<]*<\/span>/g, ''))).not.toContain('Running')
    })

    it('gives line 2 no live region, so a step stream is not announced', () => {
      const html = render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running', recentSteps: steps })])
      expect(html).not.toContain('aria-live')
      expect(html).not.toContain('role="status"')
    })

    it('puts the persona title, or the role, ahead of the step below a 420 px pane', () => {
      const persona = { displayName: 'Priya Shah', title: 'Test lead' }
      const titled = render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running', recentSteps: steps, persona })])
      expect(titled).toMatch(/hidden max-w-\[40%\] shrink-0 truncate @max-\[25\.25rem\]:block">Test lead</)
      const roled = render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running', recentSteps: steps, role: 'reviewer' })])
      expect(roled).toMatch(/@max-\[25\.25rem\]:block">reviewer</)
      expect(render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running', recentSteps: steps })])).not.toContain('max-w-[40%]')
    })

    // At 280 px the glyph leaves line 1 so the name keeps its share; line 2 takes it, before the lead.
    describe('background glyph placement below a 420 px pane', () => {
      const persona = { displayName: 'Priya Shah', title: 'Test lead' }
      const line2 = (html: string) => /<span (?:id="[^"]*" )?aria-hidden="true" class="(col-start-2[^"]*)">(.*?)<\/span><\/button>/.exec(html)
      const lucide = 'lucide-layers'

      it('keeps the glyph in the leading cluster above 25.25rem and hides that placement below it', () => {
        const html = render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running', background: true, recentSteps: steps })])
        expect(html).toMatch(/flex shrink-0 items-center gap-1 text-xs".*?<span aria-hidden="true" class="flex shrink-0 @max-\[25\.25rem\]:hidden"[^>]*><svg[^>]*lucide-layers/)
      })

      it('puts a second glyph first on line 2, before the lead and the step, shown only below 25.25rem', () => {
        const html = render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running', background: true, recentSteps: steps, persona })])
        const [, , inner] = line2(html)!
        expect(inner!.indexOf(lucide)).toBeGreaterThanOrEqual(0)
        expect(inner!.indexOf(lucide)).toBeLessThan(inner!.indexOf('Test lead'))
        expect(inner!.indexOf('Test lead')).toBeLessThan(inner!.indexOf('Searching the repo'))
        expect(inner).toMatch(/<span aria-hidden="true" class="[^"]*\bhidden\b[^"]*@max-\[25\.25rem\]:inline-flex"[^>]*><svg/)
      })

      it('keeps the screen-reader ", background" in the row name whichever placement is visible', () => {
        const html = render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running', background: true, recentSteps: steps })])
        expect(html.match(/<span class="sr-only">, background<\/span>/g)).toHaveLength(1)
      })

      it('gives a parked background row a line 2 of the glyph and the lead, only below 25.25rem, with no step or separator', () => {
        const html = render([subagentSummary({ nameOrTask: 'Park', id: 'p', status: 'parked', background: true, persona })])
        const [, classes, inner] = line2(html)!
        expect(classes).toMatch(/(^| )hidden( |$)/)
        expect(classes).toContain('@max-[25.25rem]:flex')
        expect(inner).toContain(lucide)
        expect(inner).toContain('Test lead')
        expect(inner).not.toContain('·')
        const id = /<button[^>]*aria-describedby="([^"]+)"/.exec(html)?.[1]
        expect(id).toBeDefined()
        expect(html).toContain(`<span id="${id}" aria-hidden="true"`)
        expect(html).toMatch(/text-muted-foreground @max-\[25\.25rem\]:hidden[^>]*>, Test lead</)
      })

      it('shows a parked background row with no title or role only the glyph on line 2', () => {
        const [, , inner] = line2(render([subagentSummary({ nameOrTask: 'Park', id: 'p', status: 'parked', background: true })]))!
        expect(inner).toContain(lucide)
        expect(inner).not.toContain('max-w-[40%]')
      })

      it('gives a parked foreground row no line 2 at all', () => {
        expect(line2(render([subagentSummary({ nameOrTask: 'Park', id: 'p', status: 'parked', persona })]))).toBeNull()
      })

      it('shows a background row with a step line 2 at every width', () => {
        const [, classes] = line2(render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running', background: true, recentSteps: steps })]))!
        expect(classes).not.toMatch(/(^| )hidden( |$)/)
      })
    })

    it('lays the row out as a three-column grid with line 2 in the middle column and no horizontal scroll', () => {
      const html = render([subagentSummary({ nameOrTask: 'Run', id: 'r', status: 'running', recentSteps: steps })])
      expect(html).toMatch(/grid-cols-\[auto_minmax\(0,1fr\)_auto\]/)
      expect(html).toContain('col-start-2')
      expect(html).toMatch(/class="[^"]*\bmin-h-11\b/)
      expect(html).not.toContain('overflow-x-auto')
    })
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
    for (const [button, padding] of [[header, 'py-1'], [selectedRow, 'py-1'], [otherRow, 'py-1']] as const) {
      expect(button).toMatch(/class="[^"]*\bpx-2\b[^"]*"/)
      expect(button).toContain(` ${padding} `)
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
