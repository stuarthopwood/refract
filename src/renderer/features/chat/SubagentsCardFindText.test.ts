// The repo has no jsdom: the Subagents card is rendered to a string, its markup is walked with the same `countsAsText` rule
// Find's DOM walk uses, and the match counts are compared with what the index lists for the same transcript.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Repository, SubagentSummary, TranscriptItem } from '../../../shared/model'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository
// Every disclosure is held open by a stored manual toggle, so the walk sees the Stage agents as well as the headers.
const alwaysOpen = new Proxy({}, { get: () => true })
// A live match per agent makes each card a native button, the case Find has to opt back in to.
const live = vi.hoisted(() => ({ summaries: [] as unknown[] }))

vi.mock('@/state', () => ({
  EMPTY_READOUT_ENTRY: { subagents: [] },
  useReadoutStore: (select: (state: object) => unknown) => select({ bySession: { s1: { subagents: live.summaries } } }),
  useStageToggleStore: (select: (state: object) => unknown) => select({ bySession: { s1: alwaysOpen }, setManualOpen: () => {} }),
  usePinnedPanelsStore: { getState: () => ({}) },
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} }),
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: [{ id: 's1', repositoryId: 'repo-1' }] }),
  useRepositoriesStore: (select: (state: object) => unknown) => select({ repositories: [REPOSITORY] }),
  useSyntaxTheme: () => 'github-dark'
}))
vi.mock('../right-pane/hosted-panel-actions', () => ({ openHostedPanel: vi.fn() }))

import { TooltipProvider } from '@/components/ui/tooltip'
import { DEFAULT_TRANSCRIPT_DISPLAY } from '../../../shared/transcriptDisplay'
import { countsAsText, type TextAncestor } from '../chat-nav/search/findDom'
import { buildFindIndex } from '../chat-nav/search/findIndex'
import { findSpans } from '../chat-nav/search/findMatcher'
import { subagentItem, subagentSummary } from '../subagents/viewModel/testFixtures'
import { groupTurnStages } from './groupTurnStages'
import { SubagentChainRow } from './SubagentChainRow'

const display = { ...DEFAULT_TRANSCRIPT_DISPLAY, thinking: true, toolCalls: true }

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" }
const VOID: Record<string, true> = { img: true, br: true, hr: true, input: true, path: true, circle: true, line: true, rect: true }

function attributes(source: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const [, name, value] of source.matchAll(/([a-zA-Z_:][-\w:.]*)(?:="([^"]*)")?/g)) found.set(name!, value ?? '')
  return found
}

/** The words Find's DOM walk would read from this markup, in order. */
function searchableText(html: string): string {
  const stack: TextAncestor[] = []
  let text = ''
  for (const [, closing, tag, rawAttributes, selfClosing, data] of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)/g)) {
    if (data !== undefined) {
      if (countsAsText(stack.toReversed())) text += data.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity] ?? entity) + '\n'
    } else if (closing) {
      if (!VOID[tag!]) stack.pop()
    } else if (!selfClosing && !VOID[tag!]) {
      const attrs = attributes(rawAttributes ?? '')
      stack.push({ tag: tag!, attr: (name) => attrs.get(name) ?? null })
    }
  }
  return text
}

const occurrences = (text: string, query: string) => findSpans(text, query, false).length

interface AgentSpec {
  name: string
  role?: string
  outcome?: string
}

/** One Stage per entry; a Stage's agents share a message and the Stage's `context` becomes its title. */
function card(stages: Array<{ title?: string; agents: AgentSpec[] }>): { dom: string; indexed: string } {
  const items: TranscriptItem[] = [{ kind: 'user', id: 'u1', text: 'go', at: 1 } as TranscriptItem]
  const summaries: SubagentSummary[] = []
  stages.forEach((stage, stageIndex) => {
    stage.agents.forEach((agent, specIndex) => {
      const id = `c${stageIndex}:${agent.name}`
      items.push(
        subagentItem({ name: agent.name, id, toolCallId: `c${stageIndex}`, messageId: `m${stageIndex}`, specIndex, ...(stage.title ? { context: stage.title } : {}) })
      )
      summaries.push(subagentSummary({ nameOrTask: agent.name, id, toolCallId: `c${stageIndex}`, specIndex, role: agent.role, cardSummary: agent.outcome }))
    })
    items.push({ kind: 'assistant-text', id: `gap${stageIndex}`, text: 'ok', streaming: false } as TranscriptItem)
  })
  live.summaries = summaries
  const grouped = groupTurnStages(items, true, summaries)
  const dom = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SubagentChainRow, { stages: grouped.stages, sessionId: 's1' })))
  const indexed = buildFindIndex(items, display, summaries).find((row) => row.kind === 'subagents')?.text ?? ''
  return { dom: searchableText(dom), indexed }
}

describe('Subagents card Find text', () => {
  const multi = card([
    {
      title: 'Wibble the widgets',
      agents: [
        { name: 'Zorblax', role: 'Quimby reviewer', outcome: 'Frobnicated the spline' },
        { name: 'Vexlor', role: 'Plinth auditor', outcome: 'Grommeted the flange' }
      ]
    }
  ])
  const single = card([{ title: 'Snazzle the gadgets', agents: [{ name: 'Krunkle', role: 'Yodel checker', outcome: 'Flumped the wibbet' }] }])
  const bare = card([{ agents: [{ name: 'Orbolt' }] }])

  it.each([
    ['an_agent_name', 'Zorblax'],
    ['a_role', 'Quimby'],
    ['an_outcome', 'Frobnicated'],
    ['a_stage_title', 'Wibble']
  ])('should_count_%s_in_a_multi_agent_stage_the_same_in_the_card_and_the_index', (_name, query) => {
    expect(occurrences(multi.indexed, query)).toBeGreaterThan(0)
    expect(occurrences(multi.dom, query)).toBe(occurrences(multi.indexed, query))
  })

  it.each([
    ['the_role', 'Yodel'],
    ['the_stage_title', 'Snazzle'],
    ['the_agent_name_in_the_header_chip', 'Krunkle']
  ])('should_count_%s_of_a_single_agent_stage_the_same_in_the_card_and_the_index', (_name, query) => {
    expect(occurrences(single.indexed, query)).toBeGreaterThan(0)
    expect(occurrences(single.dom, query)).toBe(occurrences(single.indexed, query))
  })

  it('should_count_the_outcome_a_single_agent_stage_shows_on_its_header_the_same_in_both', () => {
    expect(occurrences(single.indexed, 'Flumped')).toBe(1)
    expect(occurrences(single.dom, 'Flumped')).toBe(occurrences(single.indexed, 'Flumped'))
  })

  it('should_count_an_agent_name_that_only_repeats_the_stage_title_the_same_in_both', () => {
    expect(occurrences(bare.indexed, 'Orbolt')).toBeGreaterThan(0)
    expect(occurrences(bare.dom, 'Orbolt')).toBe(occurrences(bare.indexed, 'Orbolt'))
  })

  it('should_keep_the_stage_number_and_title_as_two_separate_runs', () => {
    expect(multi.indexed.split('\n')).toEqual(expect.arrayContaining(['Stage 1', 'Wibble the widgets']))
    expect(occurrences(multi.dom, 'Stage 1')).toBe(occurrences(multi.indexed, 'Stage 1'))
  })
})
