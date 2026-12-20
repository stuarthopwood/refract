// The repo has no jsdom, so the panel renders to a string; the list is a pure component, so its element tree is read directly for keys.
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { selectSessionChecklist, useChecklistStore, type SessionChecklist } from '@/state/checklist-store'
import { DEFAULT_SETTINGS, useSettingsStore } from '@/state/settings-store'
import type { ChecklistView } from '../../../../shared/checklistView'
import type { Settings } from '../../../../shared/model'
import type * as RowModule from './ChecklistRow'
import type * as RevealModule from './reveal'
import type * as StepCardModule from '@/components/StepCard'
import type * as ToggleModule from './ShowCompletedToggle'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChecklistList, ChecklistPanel } from './ChecklistPanel'
import type { ChecklistItem } from '../../../../shared/checklist'
import { makeChecklist, makeItem } from './checklist-fixtures'

vi.mock('../../chat/useRepositoryUserName', () => ({ useRepositoryUserName: () => 'Stuart Hopwood' }))
vi.mock('../../chat/useRepositoryAvatarUrl', () => ({ useRepositoryAvatarUrl: () => undefined }))

const rowProps = vi.hoisted(() => [] as ComponentProps<typeof RowModule.ChecklistRow>[])
vi.mock('./ChecklistRow', async (importOriginal) => {
  const actual = await importOriginal<typeof RowModule>()
  return {
    ChecklistRow: (props: ComponentProps<typeof RowModule.ChecklistRow>) => {
      rowProps.push(props)
      return createElement(actual.ChecklistRow, props)
    }
  }
})

const cardProps = vi.hoisted(() => [] as ComponentProps<typeof StepCardModule.StepCard>[])
vi.mock('@/components/StepCard', async (importOriginal) => {
  const actual = await importOriginal<typeof StepCardModule>()
  return {
    ...actual,
    StepCard: (props: ComponentProps<typeof StepCardModule.StepCard>) => {
      cardProps.push(props)
      return createElement(actual.StepCard, props)
    }
  }
})

const revealControl = vi.hoisted(() => ({ current: null as RevealModule.RevealViewControl | null }))
vi.mock('./reveal', async (importOriginal) => {
  const actual = await importOriginal<typeof RevealModule>()
  return {
    ...actual,
    useRevealRequest: (...args: Parameters<typeof actual.useRevealRequest>) => {
      revealControl.current = args[2]
      return actual.useRevealRequest(...args)
    }
  }
})

const toggleProps = vi.hoisted(() => ({ current: null as ComponentProps<typeof ToggleModule.ShowCompletedToggle> | null }))
vi.mock('./ShowCompletedToggle', async (importOriginal) => {
  const actual = await importOriginal<typeof ToggleModule>()
  return {
    ShowCompletedToggle: (props: ComponentProps<typeof ToggleModule.ShowCompletedToggle>) => {
      toggleProps.current = props
      return createElement(actual.ShowCompletedToggle, props)
    }
  }
})

// Server rendering reads the store's initial snapshot, so patch that too.
function seed(session: Partial<SessionChecklist> | null, sessionId = 's1'): void {
  const bySession = session === null ? {} : { [sessionId]: { ...selectSessionChecklist({ bySession: {} }, sessionId), ...session } }
  useChecklistStore.setState({ bySession })
  Object.assign(useChecklistStore.getInitialState(), { bySession })
}

const render = (sessionId: string | null = 's1'): string => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ChecklistPanel, { sessionId })))
const textOf = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

// Same reason as `seed`: server rendering never sees `setState`.
function patchSettings(patch: Partial<Settings>): void {
  const settings = { ...useSettingsStore.getInitialState().settings, ...patch }
  useSettingsStore.setState({ settings })
  Object.assign(useSettingsStore.getInitialState(), { settings })
}
const setView = (view: ChecklistView): void => patchSettings({ checklistView: view })
const setShowCompleted = (enabled: boolean): void => patchSettings({ checklistShowCompleted: enabled })

beforeEach(() => {
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  seed(null)
  patchSettings({ checklistView: 'todo', checklistShowCompleted: false })
})
afterEach(() => vi.unstubAllGlobals())

describe('ChecklistPanel', () => {
  it('renders_one_li_per_item_keyed_by_id', () => {
    const checklist = makeChecklist({ items: [makeItem({ id: 'a' }), makeItem({ id: 'b' }), makeItem({ id: 'c' })] })
    seed({ checklist, loaded: true })
    const html = render()
    expect(html.match(/<ol[ >]/g)).toHaveLength(1)
    expect(html).toMatch(/<ol aria-label="Ship it"[ >]/)
    expect(html.match(/<li[ >]/g)).toHaveLength(3)
    expect([...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1])).toEqual(['a', 'b', 'c'])
  })

  it('list_ticks_report_the_item_id', () => {
    const onTick = vi.fn()
    rowProps.length = 0
    const checklist = makeChecklist({ items: [makeItem({ id: 'a' }), makeItem({ id: 'b' })] })
    renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ChecklistList, { sessionId: 's1', checklist, view: 'all', agentRunning: true, pending: {}, refusals: {}, now: 0, showCompleted: false, pinnedId: null, onTick })))
    rowProps.find((props) => props.item.id === 'b')?.onTick('b')
    expect(onTick).toHaveBeenCalledWith('b')
  })

  describe('dependency order and parallel groups', () => {
    // i5 waits on i3 and i4, i6 on i3 and i4: i3 and i4 can run together, so can i5 and i6; i1 and i2 are plain rows.
    const items = [
      makeItem({ id: 'i5', dependsOn: ['i3', 'i4'] }),
      makeItem({ id: 'i3' }),
      makeItem({ id: 'i6', dependsOn: ['i3', 'i4'] }),
      makeItem({ id: 'i4' }),
      makeItem({ id: 'i1', status: 'complete' })
    ]
    const renderView = (view: ChecklistView): string => {
      seed({ checklist: makeChecklist({ items }), loaded: true })
      setView(view)
      setShowCompleted(true)
      return render()
    }
    const order = (html: string): string[] => [...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1] ?? '')

    it('lists_dependencies_before_the_items_that_wait_on_them', () => {
      expect(order(renderView('all'))).toEqual(['i3', 'i4', 'i1', 'i5', 'i6'])
    })

    it('wraps_each_run_of_parallel_steps_in_one_named_group', () => {
      const html = renderView('all')
      expect([...html.matchAll(/aria-label="(Can run in parallel[^"]*)"/g)].map((m) => m[1])).toEqual(['Can run in parallel: #i3, #i4, #i1', 'Can run in parallel: #i5, #i6'])
    })

    it('keeps_the_list_semantics_by_holding_a_real_ol_of_rows_inside_the_group', () => {
      const html = renderView('all')
      expect(html).toMatch(/<li[^>]*><div role="group" aria-label="Can run in parallel: #i5, #i6"[^>]*><p aria-hidden="true"[^>]*>.*?<\/p><ol><li data-slot="checklist-row"/)
      expect(html).not.toMatch(/<(?:ol|ul)[^>]*role="group"/)
      expect(html).not.toMatch(/<li[^>]*aria-hidden/)
    })

    it('hiding_a_complete_step_keeps_the_other_layers_and_groups', () => {
      const html = renderView('todo')
      expect(order(html)).toEqual(['i3', 'i4', 'i5', 'i6'])
      expect(html.match(/aria-label="Can run in parallel/g)).toHaveLength(2)
    })

    it('a_checklist_with_no_dependencies_has_no_group_and_keeps_creation_order', () => {
      seed({ checklist: makeChecklist({ items: [makeItem({ id: 'i2' }), makeItem({ id: 'i1' })] }), loaded: true })
      const html = render()
      expect(order(html)).toEqual(['i2', 'i1'])
      expect(html).not.toContain('Can run in parallel')
    })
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
    expect(textOf(render())).toContain('1 of 4 complete')
  })

  it('to_do_is_the_default_and_hides_complete_items_but_not_the_count', () => {
    const items = [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b', status: 'next' }), makeItem({ id: 'c' })]
    seed({ loaded: true, checklist: makeChecklist({ items }) })
    const html = render()
    expect([...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1])).toEqual(['b', 'c'])
    expect(textOf(html)).toContain('1 of 3 complete')
    expect(html).toContain('aria-label="Checklist view"')
    expect(html).toMatch(/data-state="active"[^>]*>To do</)
  })

  it('all_shows_every_item_with_complete_ones_muted_once_show_completed_is_on', () => {
    setView('all')
    setShowCompleted(true)
    seed({ loaded: true, checklist: makeChecklist({ items: [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b' })] }) })
    const html = render()
    expect([...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1])).toEqual(['a', 'b'])
    expect(html).toMatch(/class="[^"]*text-muted-foreground[^"]*">Item a</)
  })

  it('all_hides_complete_items_by_default_but_keeps_the_count', () => {
    setView('all')
    seed({ loaded: true, checklist: makeChecklist({ items: [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b' })] }) })
    const html = render()
    expect([...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1])).toEqual(['b'])
    expect(textOf(html)).toContain('1 of 2 complete')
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
    setShowCompleted(true)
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

  it('header_counts_completed_items_without_the_word_items', () => {
    seed({
      loaded: true,
      checklist: makeChecklist({ items: [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b' })] })
    })
    expect(textOf(render())).toContain('1 of 2 complete')
    seed({ loaded: true, checklist: makeChecklist({ items: [makeItem({ id: 'a' })] }) })
    expect(textOf(render())).toContain('0 of 1 complete')
    expect(textOf(render())).not.toContain('item complete')
  })

  it('header_holds_one_thin_progressbar_counting_the_whole_checklist_under_the_title', () => {
    const items = [...Array.from({ length: 26 }, (_, index) => makeItem({ id: `c${index}`, status: 'complete' })), ...Array.from({ length: 3 }, (_, index) => makeItem({ id: `o${index}` }))]
    seed({ loaded: true, checklist: makeChecklist({ title: 'Ship it', items }) })
    for (const view of ['todo', 'mine', 'all'] as const) {
      setView(view)
      const html = render()
      expect(html.match(/role="progressbar"/g)).toHaveLength(1)
      expect(html).toContain('aria-valuenow="26"')
      expect(html).toContain('aria-valuemax="29"')
      expect(html).toContain('aria-valuetext="26 of 29 complete"')
      expect(textOf(html)).toContain('26 of 29 complete')
      expect(textOf(html).indexOf('Ship it')).toBeLessThan(textOf(html).indexOf('26 of 29 complete'))
      expect(html).toMatch(/role="progressbar"[^>]*class="[^"]*\bh-\[3px\]/)
    }
  })

  it('an_empty_checklist_shows_no_bar_and_no_count', () => {
    seed({ loaded: true, checklist: makeChecklist({ items: [] }) })
    const html = render()
    expect(html).not.toContain('role="progressbar"')
    expect(textOf(html)).not.toContain('complete')
  })
})

describe('ChecklistList time headings', () => {
  const NOW = new Date(2026, 11, 4, 12, 0).getTime()
  const at = (hours: number, minutes = 0, day = 4): string => new Date(2026, 11, day, hours, minutes).toISOString()
  const list = (items: ChecklistItem[]): string =>
    renderToStaticMarkup(
      createElement(TooltipProvider, null, createElement(ChecklistList, { sessionId: 's1', checklist: makeChecklist({ items }), view: 'all', agentRunning: true, pending: {}, refusals: {}, now: NOW, showCompleted: true, pinnedId: null, onTick: () => {} }))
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
    expect(html).toMatch(/<ol aria-label="Complete"[ >]/)
  })

  it('a_list_with_no_timed_step_is_the_plain_list_with_no_heading', () => {
    const html = list([makeItem({ id: 'a' }), makeItem({ id: 'b' })])
    expect(headings(html)).toEqual([])
    expect(html).toMatch(/<ol aria-label="Ship it"[ >]/)
  })

  it('a_section_heading_uses_the_secondary_accent_with_more_space_above_than_the_card_gap_and_does_not_double_the_list_gap', () => {
    // Mutation: fall back to muted text, add forced-colors adjustment, or give the list its own top padding under a heading.
    const html = list([makeItem({ id: 'soon', timeBox: { kind: 'due', at: at(17, 0) } })])
    const h4 = /<h4[^>]*>/.exec(html)?.[0] ?? ''
    expect(h4).toContain('text-accent-secondary')
    expect(h4).not.toContain('text-muted-foreground')
    expect(h4).not.toContain('forced-color-adjust')
    expect(h4).toMatch(/\bpt-4\b/)
    expect(/<ol aria-label="Today"[^>]*>/.exec(html)?.[0]).not.toMatch(/\bpt-2\b/)
    expect(/<ol aria-label="Ship it"[^>]*>/.exec(list([makeItem({ id: 'a' })]))?.[0]).toMatch(/\bpt-2\b/)
  })
})

describe('ChecklistPanel Mine tab', () => {
  const items = [makeItem({ id: 'a', owner: 'human', status: 'complete' }), makeItem({ id: 'b', owner: 'agent' }), makeItem({ id: 'c', owner: 'either' })]

  it('puts_Mine_between_To_do_and_All_with_Graph_last', () => {
    seed({ loaded: true, checklist: makeChecklist({ items }) })
    expect(render()).toMatch(/>To do<.*>Mine<.*>All<.*>Graph</s)
  })

  it('keeps_the_steps_owned_by_you_or_either_of_you_dropping_complete_ones_until_Show_completed_is_on', () => {
    seed({ loaded: true, checklist: makeChecklist({ items }) })
    setView('mine')
    const html = render()
    expect([...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1])).toEqual(['c'])
    expect(html).toMatch(/data-state="active"[^>]*>Mine</)
    setShowCompleted(true)
    expect([...render().matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1])).toEqual(['a', 'c'])
  })

  it('says_none_of_the_steps_are_yours_when_the_agent_owns_them_all', () => {
    seed({ loaded: true, checklist: makeChecklist({ items: [makeItem({ id: 'b', owner: 'agent' })] }) })
    setView('mine')
    const html = render()
    expect(textOf(html)).toContain('None of the steps are yours.')
    expect(html).not.toContain('data-checklist-item')
  })

  it('counts_every_item_not_just_the_mine_ones_and_leaves_Run_with_agent_to_the_steps_that_allow_it', () => {
    seed({ loaded: true, checklist: makeChecklist({ items: [...items, makeItem({ id: 'd', owner: 'human' })] }) })
    setView('mine')
    const html = render()
    expect(textOf(html)).toContain('1 of 4 complete')
    // Run with agent shows for the either-owned step only: not for a human-owned one, an agent-owned one is not listed, and the complete one has none.
    expect(html.match(/aria-label="Run with agent: [^"]*"/g)).toEqual(['aria-label="Run with agent: Item c"'])
  })

  it('a_reveal_request_for_an_agent_step_asks_for_All', async () => {
    const setChecklistView = vi.fn(async (view: ChecklistView) => ({ ok: true, value: { ...DEFAULT_SETTINGS, checklistView: view } }))
    vi.stubGlobal('window', { refract: { settings: { setChecklistView } } })
    seed({ loaded: true, checklist: makeChecklist({ items }) })
    setView('mine')
    render()
    expect(revealControl.current?.isHidden('b')).toBe(true)
    expect(revealControl.current?.isHidden('c')).toBe(false)
    revealControl.current?.showAll('b')
    expect(setChecklistView).toHaveBeenCalledWith('all')
  })

  it('marks_Next_over_the_whole_checklist_so_a_hidden_agent_step_still_holds_it', () => {
    rowProps.length = 0
    const checklist = makeChecklist({ items: [makeItem({ id: 'a', owner: 'either', status: 'complete' }), makeItem({ id: 'b', owner: 'agent' }), makeItem({ id: 'c', owner: 'either' })] })
    const nextHolders = (['mine', 'all'] as const).map((view) => {
      rowProps.length = 0
      renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ChecklistList, { sessionId: 's1', checklist, view, agentRunning: true, pending: {}, refusals: {}, now: 0, showCompleted: true, pinnedId: null, onTick: vi.fn() })))
      return rowProps.filter((props) => props.isNext).map((props) => props.item.id)
    })
    expect(nextHolders).toEqual([[], ['b']])
  })
})

describe('ChecklistPanel list groups and Show completed', () => {
  const far = new Date(2099, 0, 1).toISOString()
  const items = [
    makeItem({ id: 'p1', group: 'Plan' }),
    makeItem({ id: 'p2', group: 'Plan', status: 'complete' }),
    makeItem({ id: 's1', group: 'Ship' }),
    makeItem({ id: 'o1' })
  ]
  const ids = (html: string): string[] => [...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1] ?? '')
  const tagText = (html: string, tag: string): string[] => [...html.matchAll(new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`, 'g'))].map((m) => m[1] ?? '')
  const renderIn = (view: ChecklistView, list: ChecklistItem[] = items): string => {
    seed({ loaded: true, checklist: makeChecklist({ items: list }) })
    setView(view)
    return render()
  }

  it('To do, Mine and All group the rows under one heading per label with Other steps last', () => {
    setShowCompleted(true)
    for (const view of ['mine', 'all'] as const) {
      const html = renderIn(view)
      expect(tagText(html, 'h4')).toEqual(['Plan', 'Ship', 'Other steps'])
      expect(ids(html)).toEqual(['p1', 'p2', 's1', 'o1'])
    }
    const todo = renderIn('todo')
    expect(tagText(todo, 'h4')).toEqual(['Plan', 'Ship', 'Other steps'])
    expect(ids(todo)).toEqual(['p1', 's1', 'o1'])
  })

  it('a_group_whose_steps_are_all_hidden_shows_no_heading', () => {
    const html = renderIn('all', [makeItem({ id: 'p1', group: 'Plan', status: 'complete' }), makeItem({ id: 's1', group: 'Ship' })])
    expect(tagText(html, 'h4')).toEqual(['Ship'])
  })

  it('with_no_label_on_any_step_the_list_has_no_group_heading', () => {
    const html = renderIn('all', [makeItem({ id: 'a' }), makeItem({ id: 'b' })])
    expect(tagText(html, 'h4')).toEqual([])
    expect(html).toMatch(/<ol aria-label="Ship it"[ >]/)
  })

  it('time_headings_nest_one_level_below_their_group_heading', () => {
    const html = renderIn('all', [makeItem({ id: 'p1', group: 'Plan', timeBox: { kind: 'due', at: far } }), makeItem({ id: 'p2', group: 'Plan' }), makeItem({ id: 's1', group: 'Ship' })])
    expect(tagText(html, 'h4')).toEqual(['Plan', 'Ship'])
    expect(tagText(html, 'h5')).toEqual(['Later', 'No date', 'No date'])
    expect(html).toMatch(/<ol aria-label="Plan, Later"[ >]/)
  })

  it('Show_completed_is_a_named_icon_toggle_in_the_tab_bar_for_Mine_and_All_only', () => {
    const toggleTag = (html: string): string => /<button[^>]*aria-label="Show completed"[^>]*>/.exec(html)?.[0] ?? ''
    for (const view of ['mine', 'all'] as const) {
      expect(toggleTag(renderIn(view))).toContain('aria-pressed="false"')
      setShowCompleted(true)
      expect(toggleTag(renderIn(view))).toContain('aria-pressed="true"')
      setShowCompleted(false)
    }
    for (const view of ['todo', 'graph'] as const) expect(renderIn(view)).not.toContain('Show completed')
  })

  it('the_toggle_never_changes_To_do_or_the_Graph', () => {
    setShowCompleted(true)
    expect(ids(renderIn('todo'))).toEqual(['p1', 's1', 'o1'])
    cardProps.length = 0
    renderIn('graph', [makeItem({ id: 'a', group: 'Plan', status: 'complete' }), makeItem({ id: 'b', group: 'Plan', dependsOn: ['a'] })])
    expect(cardProps.flatMap((card) => card.rows.map((row) => row.id))).toEqual(['a', 'b'])
  })

  it('a_complete_step_is_hidden_for_a_reveal_under_Mine_and_All_until_Show_completed_is_on', () => {
    for (const view of ['mine', 'all'] as const) {
      setShowCompleted(false)
      renderIn(view)
      expect(revealControl.current?.isHidden('p2')).toBe(true)
      expect(revealControl.current?.isHidden('p1')).toBe(false)
      setShowCompleted(true)
      renderIn(view)
      expect(revealControl.current?.isHidden('p2')).toBe(false)
    }
  })

  it('revealing_a_hidden_complete_step_asks_for_All_without_turning_the_toggle_on', async () => {
    const setChecklistView = vi.fn(async (view: ChecklistView) => ({ ok: true, value: { ...DEFAULT_SETTINGS, checklistView: view } }))
    const setChecklistShowCompleted = vi.fn()
    vi.stubGlobal('window', { refract: { settings: { setChecklistView, setChecklistShowCompleted } } })
    renderIn('mine')
    revealControl.current?.showAll('p2')
    expect(setChecklistView).toHaveBeenCalledWith('all')
    expect(setChecklistShowCompleted).not.toHaveBeenCalled()
  })

  it('pressing_the_toggle_stores_the_value_it_was_pressed_to_and_announces_it_politely', async () => {
    const setChecklistShowCompleted = vi.fn(async (enabled: boolean) => ({ ok: true, value: { ...DEFAULT_SETTINGS, checklistShowCompleted: enabled } }))
    vi.stubGlobal('window', { refract: { settings: { setChecklistShowCompleted } } })
    const announced = (): string | undefined => useChecklistStore.getState().bySession.s1?.announcement?.message
    renderIn('all')
    toggleProps.current?.onPressedChange(true)
    expect(setChecklistShowCompleted).toHaveBeenLastCalledWith(true)
    expect(announced()).toBe('Completed steps shown')
    await vi.waitFor(() => expect(useSettingsStore.getState().settings.checklistShowCompleted).toBe(true))
    setShowCompleted(true)
    renderIn('all')
    expect(toggleProps.current?.pressed).toBe(true)
    toggleProps.current?.onPressedChange(false)
    expect(setChecklistShowCompleted).toHaveBeenLastCalledWith(false)
    expect(announced()).toBe('Completed steps hidden')
    await vi.waitFor(() => expect(useSettingsStore.getState().settings.checklistShowCompleted).toBe(false))
  })

  it('a_settings_row_without_the_flag_hides_completed_steps', () => {
    const settings = { ...useSettingsStore.getInitialState().settings }
    delete settings.checklistShowCompleted
    useSettingsStore.setState({ settings })
    Object.assign(useSettingsStore.getInitialState(), { settings })
    expect(ids(renderIn('all'))).toEqual(['p1', 's1', 'o1'])
  })

  it('Show_completed_persists_and_every_session_reads_it', async () => {
    const setChecklistShowCompleted = vi.fn(async (enabled: boolean) => ({ ok: true, value: { ...DEFAULT_SETTINGS, checklistShowCompleted: enabled } }))
    vi.stubGlobal('window', { refract: { settings: { setChecklistShowCompleted } } })
    await useSettingsStore.getState().setChecklistShowCompleted(true)
    expect(setChecklistShowCompleted).toHaveBeenCalledWith(true)
    setShowCompleted(useSettingsStore.getState().settings.checklistShowCompleted ?? false)
    setView('all')
    for (const sessionId of ['s1', 's2']) {
      seed({ loaded: true, checklist: makeChecklist({ items }) }, sessionId)
      expect(ids(render(sessionId))).toEqual(['p1', 'p2', 's1', 'o1'])
    }
  })

  it('a_pinned_complete_step_is_listed_under_All_with_the_toggle_off', () => {
    const list = (pinnedId: string | null): string[] => {
      const checklist = makeChecklist({ items })
      return ids(renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ChecklistList, { sessionId: 's1', checklist, view: 'all', agentRunning: true, pending: {}, refusals: {}, now: 0, showCompleted: false, pinnedId, onTick: vi.fn() }))))
    }
    expect(list('p2')).toEqual(['p1', 'p2', 's1', 'o1'])
    expect(list(null)).toEqual(['p1', 's1', 'o1'])
  })

  it('Mine_and_All_with_everything_complete_say_how_to_review_them', () => {
    const done = [makeItem({ id: 'a', status: 'complete' })]
    expect(textOf(renderIn('mine', done))).toContain('All of your steps are complete. Turn on Show completed to review them.')
    expect(textOf(renderIn('all', done))).toContain('All items are complete. Turn on Show completed to review them.')
    expect(textOf(renderIn('todo', done))).not.toContain('Turn on Show completed')
  })
})

describe('ChecklistPanel Graph view', () => {
  const demo = [
    makeItem({ id: 'i1', group: 'Plan', status: 'complete' }),
    makeItem({ id: 'i2', group: 'Plan', dependsOn: ['i1'] }),
    makeItem({ id: 'i3', group: 'Ship', dependsOn: ['i2'] }),
    makeItem({ id: 'i4', group: 'Ship', dependsOn: ['i2'] }),
    makeItem({ id: 'i5', dependsOn: ['i3'] })
  ]
  const pair = 'aria-label="Can run in parallel: #i3, #i4"'
  const renderGraph = (items: ChecklistItem[], view: ChecklistView = 'graph'): string => {
    cardProps.length = 0
    seed({ checklist: makeChecklist({ items }), loaded: true })
    setView(view)
    return render()
  }
  const rowIds = (card: (typeof cardProps)[number]): string[] => card.rows.map((row) => row.id)

  it('Given the demo checklist, Then the cards are the group labels in order and Other steps last', () => {
    renderGraph(demo)
    expect(cardProps.map((card) => [card.heading, rowIds(card)])).toEqual([['Plan', ['i1', 'i2']], ['Ship', ['i3', 'i4']], ['Other steps', ['i5']]])
  })

  it('Given no step has a group label, Then there is one card with no heading', () => {
    renderGraph(demo.map((item) => makeItem({ ...item, group: undefined })))
    expect(cardProps).toHaveLength(1)
    expect(cardProps[0]?.heading).toBeNull()
    expect(rowIds(cardProps[0] as (typeof cardProps)[number])).toEqual(['i1', 'i2', 'i3', 'i4', 'i5'])
  })

  it('Given a waits-on link, When it is opened, Then a reveal is requested for that step in this checklist', () => {
    const requestReveal = vi.fn()
    const original = useChecklistStore.getState().requestReveal
    useChecklistStore.setState({ requestReveal })
    try {
      renderGraph(demo)
      cardProps[0]?.onOpen('i1')
      expect(requestReveal).toHaveBeenCalledExactlyOnceWith({ sessionId: 's1', checklistId: 'p1', itemId: 'i1' })
    } finally {
      useChecklistStore.setState({ requestReveal: original })
    }
  })

  it('Given a parallel pair, Then the list, the graph box and the card all bracket the same pair, the graph box hidden from assistive tech', () => {
    const brackets = (html: string): string[] => html.match(/<div[^>]*data-slot="parallel-bracket"[^>]*>/g) ?? []
    const named = brackets(renderGraph(demo, 'all')).filter((tag) => tag.includes(pair))
    expect(named).toHaveLength(1)
    const inGraph = brackets(renderGraph(demo))
    expect(inGraph).toHaveLength(2)
    expect(inGraph.filter((tag) => tag.includes(pair))).toHaveLength(1)
    expect(inGraph.filter((tag) => tag.includes('aria-hidden="true"'))).toHaveLength(1)
  })

  it('Given the Graph, Then the list rows are not rendered; Given All, Then no card is', () => {
    expect(renderGraph(demo)).not.toContain('data-checklist-item')
    setShowCompleted(true)
    const html = renderGraph(demo, 'all')
    expect(cardProps).toHaveLength(0)
    expect([...html.matchAll(/data-checklist-item="([^"]+)"/g)].map((m) => m[1])).toEqual(['i1', 'i2', 'i3', 'i4', 'i5'])
  })
})
