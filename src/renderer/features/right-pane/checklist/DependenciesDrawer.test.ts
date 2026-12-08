// The repo has no jsdom, so the drawer renders to a string; the picker only mounts after Edit, which needs a click.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ChecklistItem } from '../../../../shared/checklist'
import { DependenciesDrawer } from './DependenciesDrawer'

const makeItem = (id: string, text: string, status: ChecklistItem['status'], dependsOn?: string[]): ChecklistItem => ({
  id,
  text,
  status,
  owner: 'either',
  requiresValue: false,
  agentCompletable: true,
  rev: 1,
  statusRev: 1,
  createdBy: 'agent',
  updatedBy: 'agent',
  editedByDeveloper: false,
  lastDeveloperOps: [],
  ...(dependsOn ? { dependsOn } : {})
})

const render = (item: ChecklistItem, items: readonly ChecklistItem[]): string =>
  renderToStaticMarkup(createElement(DependenciesDrawer, { sessionId: 's1', checklistId: 'c1', item, items, onReveal: vi.fn() }))

const textOf = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
const buttons = (html: string): string[] => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((match) => textOf(match[1] ?? '').trim())

describe('DependenciesDrawer', () => {
  it('a_complete_dependency_says_done_and_an_incomplete_one_says_open_in_the_button_text', () => {
    const a = makeItem('1', 'Write the spec', 'complete')
    const b = makeItem('2', 'Review it', 'in_progress')
    const item = makeItem('3', 'Ship', 'upcoming', ['1', '2'])
    expect(buttons(render(item, [a, b, item]))).toEqual(['#1 Write the spec done', '#2 Review it open', 'Edit'])
  })

  it('a_missing_dependency_shows_not_found_and_is_not_a_button', () => {
    const a = makeItem('1', 'Write the spec', 'complete')
    const item = makeItem('3', 'Ship', 'upcoming', ['1', '9'])
    const html = render(item, [a, item])
    expect(textOf(html)).toContain('#9 (not found)')
    expect(buttons(html).some((label) => label.includes('#9'))).toBe(false)
    expect(buttons(html)).toEqual(['#1 Write the spec done', 'Edit'])
  })

  it('a_step_with_no_dependencies_reads_no_dependencies_yet_with_edit', () => {
    const item = makeItem('3', 'Ship', 'upcoming')
    const html = render(item, [item])
    expect(textOf(html)).toContain('No dependencies yet.')
    expect(buttons(html)).toEqual(['Edit'])
  })
})
