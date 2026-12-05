// The repo has no jsdom, so the row is rendered to a static string; the click handler is captured through a wrapped `Button`.
// Each test names the mutation that fails it.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assistantText, subagentItem, subagentSummary } from '../subagents/viewModel/testFixtures'
import { foldLabel } from './foldStages'
import { groupSubagentStages, isStageGroup, type StageGroup } from './groupSubagentStages'
import { StageFoldRow } from './StageFoldRow'

const toggles = vi.hoisted(() => ({ bySession: {} as Record<string, Record<string, boolean>>, setManualOpen: vi.fn() }))
const clicks = vi.hoisted(() => ({ onClick: undefined as (() => void) | undefined }))
vi.mock('@/state', () => ({
  useStageToggleStore: (select: (state: object) => unknown) => select({ bySession: toggles.bySession, setManualOpen: toggles.setManualOpen })
}))
vi.mock('@/components/ui/button', async (importOriginal) => {
  const original = await importOriginal<{ Button: (props: { onClick?: () => void }) => unknown }>()
  // The hoisted factory cannot see the file's static imports, so `createElement` comes from a dynamic import.
  const { createElement: h } = await import('react')
  return {
    ...original,
    Button: (props: { onClick?: () => void }) => {
      clicks.onClick = props.onClick
      return h(original.Button as never, props)
    }
  }
})

function foldedStages(count: number): StageGroup[] {
  const items = Array.from({ length: count }, (_, index) => [
    assistantText(`t${index}`),
    subagentItem({ name: `A${index}`, id: `call${index}:A${index}`, toolCallId: `call${index}`, messageId: `m${index}`, status: 'done' })
  ]).flat()
  const summaries = Array.from({ length: count }, (_, index) => subagentSummary({ nameOrTask: `A${index}`, id: `call${index}:A${index}`, toolCallId: `call${index}`, status: 'finished' }))
  return groupSubagentStages(items, summaries).filter(isStageGroup)
}

const render = (stages: StageGroup[], sessionId: string | null = 's1') =>
  renderToStaticMarkup(createElement(StageFoldRow, { id: 'fold:x', stages, sessionId, renderStage: (stage) => createElement('i', { 'data-stage': stage.id }) }))

const buttonOf = (html: string) => html.match(/<button[^>]*>[\s\S]*?<\/button>/)![0]

beforeEach(() => {
  toggles.bySession = {}
  toggles.setManualOpen.mockClear()
  clicks.onClick = undefined
})

describe('StageFoldRow', () => {
  it('starts closed and never opens itself, with or without a Session', () => {
    // Mutation: pass `true` as the auto-open, or latch an open state.
    const stages = foldedStages(3)
    for (const sessionId of ['s1', null]) {
      const html = render(stages, sessionId)
      expect(buttonOf(html)).toContain('aria-expanded="false"')
      expect(html).not.toContain('data-stage=')
    }
  })

  it('names the button by its visible text, so a voice-control user can say what they read (WCAG 2.5.3)', () => {
    // Mutation: put back an aria-label that does not start with the visible label.
    const stages = foldedStages(3)
    const button = buttonOf(render(stages))
    expect(button).not.toContain('aria-label')
    const visibleText = button
      .split('>')
      .map((part) => part.split('<')[0])
      .join('')
    expect(visibleText.trim()).toBe(foldLabel(stages))
  })

  it("follows the developer's own toggle: open shows the Stage lines and flips aria-expanded", () => {
    // Mutation: ignore the stored toggle, or render the lines while closed.
    const stages = foldedStages(3)
    toggles.bySession = { s1: { 'fold:x': true } }
    const html = render(stages)
    expect(buttonOf(html)).toContain('aria-expanded="true"')
    expect(html.match(/data-stage=/g)).toHaveLength(3)
    expect(buttonOf(html)).toContain('rotate-90')
  })

  it('asks to open when closed and to close when open', () => {
    // Mutation: always send `true`.
    const stages = foldedStages(2)
    render(stages)
    clicks.onClick!()
    expect(toggles.setManualOpen).toHaveBeenLastCalledWith('s1', 'fold:x', true)
    toggles.bySession = { s1: { 'fold:x': true } }
    render(stages)
    clicks.onClick!()
    expect(toggles.setManualOpen).toHaveBeenLastCalledWith('s1', 'fold:x', false)
  })

  it('points aria-controls at the list it opens into', () => {
    const html = render(foldedStages(2))
    const controls = buttonOf(html).match(/aria-controls="([^"]+)"/)?.[1]
    expect(controls).toBeDefined()
    expect(html).toContain(`<div id="${controls}">`)
  })
})
