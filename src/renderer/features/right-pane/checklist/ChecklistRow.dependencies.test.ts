import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChecklistRow } from './ChecklistRow'
import { dependsOnLabel } from './DependsOnDisclosure'
import { waitingChipText, waitingLabel } from './checklist-dependencies'
import { makeItem } from './checklist-fixtures'
import { canRunWithAgent, runWithAgentReason } from './item-controls'
import type { ChecklistItem } from '../../../../shared/checklist'
import { useChecklistHighlightStore } from '@/state/checklist-highlight'
import { TooltipProvider } from '@/components/ui/tooltip'

const render = (item: ChecklistItem) =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(ChecklistRow, { item, sessionId: 's1', checklistId: 'c1', agentRunning: true, isNext: false, agentName: 'Refract', pending: false, onTick: vi.fn() })
    )
  )

// Reads the text a browser would show by dropping everything between a `<` and its `>`; a character scan, not a regex, so no partial tag survives.
function visibleText(html: string): string {
  let out = ''
  let inTag = false
  for (const ch of html) {
    if (ch === '<') inTag = true
    else if (ch === '>') inTag = false
    else if (!inTag) out += ch
  }
  return out
}

// i2 waits on i1 (a chain); i4 waits on i2 and i3 (a diamond join).
const chain = makeItem({ id: 'i2', status: 'upcoming', agentCompletable: true, dependsOn: ['i1'], waitingOn: ['i1'] })
const join = makeItem({ id: 'i4', status: 'upcoming', agentCompletable: true, dependsOn: ['i2', 'i3'], waitingOn: ['i2', 'i3'] })
const free = makeItem({ id: 'i1', status: 'next', agentCompletable: true })

describe('ChecklistRow dependencies', () => {
  it('names_who_it_waits_on_in_the_deps_toggle_with_the_reason_and_a_disabled_run_button_together', () => {
    for (const [item, line] of [[chain, 'Waiting on #i1'], [join, 'Waiting on #i2, #i3']] as const) {
      const html = render(item)
      expect(html).not.toContain('data-waiting-line')
      const ids = item.waitingOn ?? []
      const count = dependsOnLabel(item.dependsOn?.length ?? 0)
      expect(html).toContain(`aria-label="${waitingChipText(ids)}. ${count} for ${item.text}${ids.length > 1 ? `; ${waitingLabel(ids)}` : ''}"`)
      expect(canRunWithAgent(item)).toBe(false)
      expect(runWithAgentReason(item, true)).toBe(line)
    }
  })

  it('shows_nothing_extra_on_an_item_that_waits_on_nothing', () => {
    expect(render(free)).not.toContain('data-waiting-line')
    expect(canRunWithAgent(free)).toBe(true)
    expect(runWithAgentReason(free, true)).toBeNull()
  })

  it('a_complete_item_never_shows_the_line', () => {
    expect(render(makeItem({ id: 'i5', status: 'complete', dependsOn: ['i1'] }))).not.toContain('data-waiting-line')
  })
})

// The same chain and diamond as one checklist: the waiting line, the Run with agent button, the highlight and the disclosure read one snapshot.
describe('ChecklistRow dependencies agree for one checklist', () => {
  const i3 = makeItem({ id: 'i3', status: 'next' })
  const items = [free, chain, i3, join]
  const text = visibleText
  // Server rendering reads a store's initial state, so a hover is set on both the live state and that snapshot; the pristine rows are put back after each test.
  const pristineRows = useChecklistHighlightStore.getInitialState().rows
  const setRows = (rows: typeof pristineRows) => {
    useChecklistHighlightStore.setState({ rows })
    Object.assign(useChecklistHighlightStore.getInitialState(), { rows })
  }
  const hover = (itemId: string) => {
    useChecklistHighlightStore.getState().show(items, itemId)
    setRows(useChecklistHighlightStore.getState().rows)
  }

  beforeEach(() => setRows(pristineRows))
  afterEach(() => setRows(pristineRows))

  it('every_waiting_item_has_a_line_a_blocked_button_and_a_disclosure_counting_its_dependencies', () => {
    for (const item of items) {
      const html = render(item)
      const waiting = item.waitingOn ?? []
      const count = (item.dependsOn ?? []).length
      expect(html.includes('Waiting on #'), item.id).toBe(waiting.length > 0)
      expect(canRunWithAgent(item), item.id).toBe(waiting.length === 0)
      const label = waiting.length > 0 ? waitingChipText(waiting) : `${count} ${count === 1 ? 'dep' : 'deps'}`
      expect(html, item.id).toContain(count === 0 ? `aria-label="Depends on for ${item.text}"` : `>${label}</button>`)
    }
  })

  it('a_waiting_row_renders_its_run_button_aria_disabled_with_the_reason_attached', () => {
    for (const item of [chain, join]) {
      const html = render(item)
      const runButton = html.match(new RegExp(`<button[^>]*aria-label="Run with agent: ${item.text}"[^>]*>`))?.[0]
      expect(runButton, item.id).toContain('aria-disabled="true"')
      expect(runButton, item.id).toContain('aria-describedby=')
    }
    const unblocked = render(makeItem({ id: 'i1', status: 'next' }))
    expect(unblocked.match(/<button[^>]*aria-label="Run with agent[^>]*>/)?.[0]).toContain('aria-disabled="false"')
  })

  it('hovering_the_join_marks_the_rows_it_waits_on_and_the_line_names_the_same_rows', () => {
    hover('i4')
    for (const dependency of join.waitingOn ?? []) {
      const html = render(items.find((entry) => entry.id === dependency)!)
      expect(html).toContain('data-dependency-highlight="blocks"')
      expect(text(html)).toContain('Blocks #i4')
    }
    expect(render(join)).not.toContain('data-dependency-label')
    expect(render(free)).not.toContain('data-dependency-label')
  })

  it('hovering_a_dependency_marks_what_waits_on_it', () => {
    hover('i2')
    const html = render(join)
    expect(html).toContain('data-dependency-highlight="depends on"')
    expect(text(html)).toContain('Depends on #i2')
    expect(text(render(free))).toContain('Blocks #i2')
  })

  it('marks_a_row_by_text_and_ring_never_by_a_layout_change', () => {
    hover('i4')
    const html = render(chain)
    expect(html).toContain('ring-2 ring-inset')
    expect(html).toMatch(/<span data-dependency-label[^>]*absolute/)
  })

  it('shows_both_dependency_labels_in_the_accent_text_colour_on_a_muted_chip_and_keeps_the_ring', () => {
    hover('i4')
    const blocks = render(chain)
    hover('i2')
    const dependsOn = render(join)
    for (const [html, relation] of [[blocks, 'blocks'], [dependsOn, 'depends on']] as const) {
      const label = html.match(/<span data-dependency-label[^>]*>/)?.[0]
      expect(label, relation).toMatch(/class="[^"]*\btext-accent-text\b/)
      expect(label, relation).toContain('forced-colors:text-[CanvasText]')
      expect(label, relation).toMatch(/class="[^"]*\bbg-muted\b/)
      expect(label, relation).not.toMatch(/\btext-foreground\b/)
      expect(html.match(/<li[^>]*>/)?.[0], relation).toContain('ring-2 ring-inset ring-ring')
    }
  })

  it('reserves_the_labels_height_above_every_row_so_the_label_never_covers_text', () => {
    // The label is text-xs leading-none (12px); pt-4 is 16px. Mutation: shrink the top padding below the label's height.
    for (const html of [render(free), render(chain)]) expect(html).toMatch(/<li[^>]*class="[^"]*\bpy-4\b/)
  })

  it('places_the_dependency_label_inside_the_card_top_edge_with_all_four_corners_rounded', () => {
    // Mutation: put the label back on top-0 with rounded-b-sm, which clips it against the card's rounded top corners.
    hover('i4')
    const label = render(chain).match(/<span data-dependency-label[^>]*>/)?.[0]
    expect(label).toMatch(/class="[^"]*\btop-1\b/)
    expect(label).toMatch(/class="[^"]*\brounded-sm\b/)
    expect(label).not.toMatch(/class="[^"]*\btop-0\b/)
    expect(label).not.toMatch(/class="[^"]*\brounded-b-sm\b/)
  })
})
