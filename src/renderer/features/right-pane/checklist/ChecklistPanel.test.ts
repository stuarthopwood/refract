// The repo has no jsdom, so the panel renders to a string; the list is a pure component, so its element tree is read directly for keys.
import { createElement, isValidElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { selectSessionChecklist, useChecklistStore, type SessionChecklist } from '@/state/checklist-store'
import { DEFAULT_SETTINGS, useSettingsStore } from '@/state/settings-store'
import type { ChecklistView } from '../../../../shared/checklistView'
import { ChecklistList, ChecklistPanel } from './ChecklistPanel'
import type { ChecklistItem } from '../../../../shared/checklist'
import { makeChecklist, makeItem } from './checklist-fixtures'

// Server rendering reads the store's initial snapshot, so patch that too.
function seed(session: Partial<SessionChecklist> | null, sessionId = 's1'): void {
  const bySession = session === null ? {} : { [sessionId]: { ...selectSessionChecklist({ bySession: {} }, sessionId), ...session } }
  useChecklistStore.setState({ bySession })
  Object.assign(useChecklistStore.getInitialState(), { bySession })
}

const render = (sessionId: string | null = 's1'): string => renderToStaticMarkup(createElement(ChecklistPanel, { sessionId }))
const textOf = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

// Same reason as `seed`: server rendering never sees `setState`.
function setView(view: ChecklistView): void {
  const settings = { ...DEFAULT_SETTINGS, checklistView: view }
  useSettingsStore.setState({ settings })
  Object.assign(useSettingsStore.getInitialState(), { settings })
}

beforeEach(() => {
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  seed(null)
  setView('todo')
})
afterEach(() => vi.unstubAllGlobals())

describe('ChecklistPanel', () => {
  it('renders_one_li_per_item_keyed_by_id', () => {
    const checklist = makeChecklist({ items: [makeItem({ id: 'a' }), makeItem({ id: 'b' }), makeItem({ id: 'c' })] })
    seed({ checklist, loaded: true })
    const html = render()
    expect(html.match(/<ol[ >]/g)).toHaveLength(1)
    expect(html).toContain('<ol aria-label="Ship it">')
    expect(html.match(/<li[ >]/g)).toHaveLength(3)
    expect([...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1])).toEqual(['a', 'b', 'c'])

    const list = ChecklistList({ sessionId: 's1', checklist, view: 'all', agentRunning: true, pending: {}, refusals: {}, now: 0, onTick: () => {} })
    const runs = list.props.children as ReactElement<{ children: ReactElement[] }>[]
    const rows = (runs[0]?.props.children as ReactElement<{ children: ReactElement[] }>[]).find((child) => child?.type === 'ol')?.props.children as ReactElement[]
    expect(rows.every(isValidElement)).toBe(true)
    expect(rows.map((row) => row.key)).toEqual(['a', 'b', 'c'])
  })

  it('list_ticks_report_the_item_id', () => {
    const onTick = vi.fn()
    const checklist = makeChecklist({ items: [makeItem({ id: 'a' }), makeItem({ id: 'b' })] })
    const listOl = ChecklistList({ sessionId: 's1', checklist, view: 'all', agentRunning: true, pending: {}, refusals: {}, now: 0, onTick }).props.children as ReactElement<{ children: ReactElement[] }>[]
    const rows = (listOl[0]?.props.children as ReactElement<{ children: ReactElement[] }>[]).find((child) => child?.type === 'ol')?.props.children as ReactElement<{ onTick: (itemId: string) => void }>[]
    rows[1]?.props.onTick('b')
    expect(onTick).toHaveBeenCalledWith('b')
  })

  it('rows_get_their_pending_and_refusal_state', () => {
    seed({
      checklist: makeChecklist({ items: [makeItem({ id: 'a' }), makeItem({ id: 'b' })] }),
      loaded: true,
      pending: { a: true },
      refusals: { b: { code: 'item_changed', message: 'm', op: 'tick', status: 'blocked' } }
    })
    const html = render()
    expect(html.match(/aria-busy="true"/g)).toHaveLength(1)
    expect(html).toContain('The agent changed this item to blocked.')
  })

  it('live_region_stays_mounted', () => {
    for (const state of [null, { loaded: true }, { toolUnavailable: true }, { loaded: true, checklist: makeChecklist() }]) {
      seed(state)
      expect(render()).toMatch(/<div role="status" aria-live="polite" aria-atomic="true" class="sr-only">/)
    }
    expect(render(null)).toContain('role="status"')
  })

  it('shows_tool_unavailable', () => {
    seed({ toolUnavailable: true, loaded: true })
    const html = render()
    expect(textOf(html)).toContain('The agent can&#x27;t use checklists in this session. Restart the session to try again.')
    expect(html).not.toContain('No checklist yet')
  })

  it('never_silently_empty', () => {
    seed(null)
    expect(textOf(render())).toContain('Loading checklist')
    expect(textOf(render(null))).toContain('No Session open')
    seed({ loaded: true })
    expect(textOf(render())).toContain('No checklist yet')
    seed({ loaded: true, checklist: makeChecklist({ items: [] }) })
    expect(textOf(render())).toContain('This checklist has no items yet.')
    expect(textOf(render())).not.toContain('0 of 0')
  })

  it('store_error_shows_user_copy_and_retry_never_the_raw_message', () => {
    seed({ error: 'rust exploded', errorCode: 'store-failed', loaded: true })
    const html = render()
    expect(html).toMatch(/role="alert"[^>]*>(?:(?!<\/div>).)*Couldn&#x27;t read this session&#x27;s checklist/)
    expect(html).toContain('Retry')
    expect(textOf(html)).not.toContain('rust exploded')
  })

  it('unsupported_store_error_offers_no_retry', () => {
    seed({ error: 'newer', errorCode: 'store-unsupported', loaded: true })
    const html = render()
    expect(textOf(html)).toContain('newer version of Refract')
    expect(html).not.toContain('Retry')
  })

  it('only_complete_items_count_as_done', () => {
    const items = [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b', status: 'next' }), makeItem({ id: 'c', status: 'in_progress' }), makeItem({ id: 'd', status: 'blocked' })]
    seed({ loaded: true, checklist: makeChecklist({ items }) })
    expect(textOf(render())).toContain('1 of 4 items complete')
  })

  it('to_do_is_the_default_and_hides_complete_items_but_not_the_count', () => {
    const items = [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b', status: 'next' }), makeItem({ id: 'c' })]
    seed({ loaded: true, checklist: makeChecklist({ items }) })
    const html = render()
    expect([...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1])).toEqual(['b', 'c'])
    expect(textOf(html)).toContain('1 of 3 items complete')
    expect(html).toContain('aria-label="Checklist view"')
    expect(html).toMatch(/data-state="active"[^>]*>To do</)
  })

  it('all_shows_every_item_with_complete_ones_muted', () => {
    setView('all')
    seed({ loaded: true, checklist: makeChecklist({ items: [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b' })] }) })
    const html = render()
    expect([...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1])).toEqual(['a', 'b'])
    expect(html).toMatch(/class="[^"]*text-muted-foreground[^"]*">Item a</)
  })

  it('to_do_with_everything_complete_says_so', () => {
    seed({ loaded: true, checklist: makeChecklist({ items: [makeItem({ id: 'a', status: 'complete' })] }) })
    const html = render()
    expect(textOf(html)).toContain('All items are complete.')
    expect(html).not.toContain('data-checklist-item')
  })

  it('changing_the_view_persists_and_every_session_reads_it', async () => {
    const setChecklistView = vi.fn(async (view: ChecklistView) => ({ ok: true, value: { ...DEFAULT_SETTINGS, checklistView: view } }))
    vi.stubGlobal('window', { refract: { settings: { setChecklistView } } })
    await useSettingsStore.getState().setChecklistView('all')
    expect(setChecklistView).toHaveBeenCalledWith('all')
    setView(useSettingsStore.getState().settings.checklistView ?? 'todo')
    const items = [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b' })]
    for (const sessionId of ['s1', 's2']) {
      seed({ loaded: true, checklist: makeChecklist({ items }) }, sessionId)
      expect(render(sessionId).match(/data-checklist-item=/g)).toHaveLength(2)
    }
    vi.unstubAllGlobals()
  })

  it('region_is_programmatically_focusable_and_named', () => {
    seed(null)
    expect(render()).toMatch(/<section[^>]*aria-label="Checklist"[^>]*tabindex="-1"|<section[^>]*tabindex="-1"[^>]*aria-label="Checklist"/)
  })

  it('error_keeps_the_held_checklist_visible', () => {
    seed({ error: 'store-failed', loaded: true, checklist: makeChecklist({ title: 'Ship it' }) })
    expect(textOf(render())).toContain('Ship it')
  })

  it('header_counts_completed_items_in_item_wording', () => {
    seed({
      loaded: true,
      checklist: makeChecklist({ items: [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b' })] })
    })
    expect(textOf(render())).toContain('1 of 2 items complete')
    seed({ loaded: true, checklist: makeChecklist({ items: [makeItem({ id: 'a' })] }) })
    expect(textOf(render())).toContain('0 of 1 item complete')
  })
})

describe('ChecklistList time headings', () => {
  const NOW = new Date(2026, 11, 4, 12, 0).getTime()
  const at = (hours: number, minutes = 0, day = 4): string => new Date(2026, 11, day, hours, minutes).toISOString()
  const list = (items: ChecklistItem[]): string =>
    renderToStaticMarkup(
      createElement(ChecklistList, { sessionId: 's1', checklist: makeChecklist({ items }), view: 'all', agentRunning: true, pending: {}, refusals: {}, now: NOW, onTick: () => {} })
    )
  const headings = (html: string): string[] => [...html.matchAll(/<h4[^>]*>([^<]*)<\/h4>/g)].map((m) => m[1] ?? '')

  it('timed_steps_sit_under_text_headings_in_time_order_and_empty_groups_show_none', () => {
    const html = list([
      makeItem({ id: 'plain' }),
      makeItem({ id: 'late', timeBox: { kind: 'due', at: at(9, 0, 9) } }),
      makeItem({ id: 'past', timeBox: { kind: 'due', at: at(9, 0) } }),
      makeItem({ id: 'soon', timeBox: { kind: 'due', at: at(17, 0) } })
    ])
    expect(headings(html)).toEqual(['Overdue', 'Today', 'Later', 'No date'])
    expect([...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1])).toEqual(['past', 'soon', 'late', 'plain'])
    expect(html).not.toMatch(/<h4[^>]*aria-hidden/)
  })

  it('a_group_with_no_step_shows_no_heading', () => {
    const html = list([makeItem({ id: 'soon', timeBox: { kind: 'due', at: at(17, 0) } }), makeItem({ id: 'plain' })])
    expect(headings(html)).toEqual(['Today', 'No date'])
  })

  it('complete_steps_follow_the_groups_under_a_plain_labelled_list_without_a_heading', () => {
    const html = list([makeItem({ id: 'soon', timeBox: { kind: 'due', at: at(17, 0) } }), makeItem({ id: 'done', status: 'complete' })])
    expect(headings(html)).toEqual(['Today'])
    expect(html).toContain('<ol aria-label="Complete">')
  })

  it('a_list_with_no_timed_step_is_the_plain_list_with_no_heading', () => {
    const html = list([makeItem({ id: 'a' }), makeItem({ id: 'b' })])
    expect(headings(html)).toEqual([])
    expect(html).toContain('<ol aria-label="Ship it">')
  })
})

