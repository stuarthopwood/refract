import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ChecklistRow } from './ChecklistRow'
import { makeItem } from './checklist-fixtures'
import { canDoItem, doItemHint } from './item-controls'
import type { ChecklistItem } from '../../../../shared/checklist'

const render = (item: ChecklistItem) =>
  renderToStaticMarkup(createElement(ChecklistRow, { item, sessionId: 's1', checklistId: 'c1', agentRunning: true, pending: false, onTick: vi.fn() }))

// i2 waits on i1 (a chain); i4 waits on i2 and i3 (a diamond join).
const chain = makeItem({ id: 'i2', status: 'upcoming', agentCompletable: true, dependsOn: ['i1'], waitingOn: ['i1'] })
const join = makeItem({ id: 'i4', status: 'upcoming', agentCompletable: true, dependsOn: ['i2', 'i3'], waitingOn: ['i2', 'i3'] })
const free = makeItem({ id: 'i1', status: 'next', agentCompletable: true })

describe('ChecklistRow dependencies', () => {
  it('shows_the_waiting_line_the_hint_and_a_disabled_do_button_together', () => {
    for (const [item, line] of [[chain, 'Waiting on #i1'], [join, 'Waiting on #i2, #i3']] as const) {
      expect(render(item)).toContain(line)
      expect(canDoItem(item)).toBe(false)
      expect(doItemHint(item, true)).toBe(`${line} first.`)
    }
  })

  it('shows_nothing_extra_on_an_item_that_waits_on_nothing', () => {
    expect(render(free)).not.toContain('data-waiting-line')
    expect(canDoItem(free)).toBe(true)
    expect(doItemHint(free, true)).toBeNull()
  })

  it('a_complete_item_never_shows_the_line', () => {
    expect(render(makeItem({ id: 'i5', status: 'complete', dependsOn: ['i1'] }))).not.toContain('data-waiting-line')
  })
})
