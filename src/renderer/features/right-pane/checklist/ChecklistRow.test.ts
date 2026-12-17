// The repo has no jsdom, so rows render to a string; CheckboxItem is wrapped to record the props a row gives it, so the tick's wired handler can be called.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { draftKey, selectItemDraft, useChecklistDraftsStore } from '@/state/checklist-drafts'
import type { ItemRefusal } from '@/state/checklist-store'
import type { ChecklistItem } from '../../../../shared/checklist'
import { ChecklistRow } from './ChecklistRow'
import { TooltipProvider } from '@/components/ui/tooltip'
import { markupText } from '@/features/settings/markupText'
import { makeItem } from './checklist-fixtures'
import type * as CheckboxModule from '@/components/ui/checkbox'

const { ticks } = vi.hoisted(() => ({ ticks: [] as { onCheckedChange?: (checked: boolean) => void }[] }))

vi.mock('@/components/ui/checkbox', async (importOriginal) => {
  const actual = await importOriginal<typeof CheckboxModule>()
  return {
    ...actual,
    CheckboxItem: (props: Parameters<typeof actual.CheckboxItem>[0]) => {
      ticks.push(props)
      return actual.CheckboxItem(props)
    }
  }
})

const ROW_DEFAULTS = { sessionId: 's1', checklistId: 'p1', agentRunning: true, isNext: false, agentName: 'Refract' }

const render = (item: ChecklistItem, extra: { pending?: boolean; refusal?: ItemRefusal; isNext?: boolean; sessionId?: string; assigneeName?: string } = {}): string =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(
        'ol',
        null,
        createElement(ChecklistRow, {
          ...ROW_DEFAULTS,
          ...(extra.sessionId === undefined ? {} : { sessionId: extra.sessionId }),
          item,
          isNext: extra.isNext ?? false,
          pending: extra.pending ?? false,
          onTick: () => {},
          refusal: extra.refusal,
          assigneeName: extra.assigneeName
        })
      )
    )
  )

const tickTag = (html: string): string => /<button[^>]*role="checkbox"[^>]*>/.exec(html)?.[0] ?? ''
// Text a sighted user sees: each screen-reader-only span is cut out by its exact markup, not by a tag pattern.
const visibleTextOf = (html: string): string => {
  const [head = '', ...rest] = html.split('<span class="sr-only">')
  return markupText([head, ...rest.map((part) => part.slice(part.indexOf('</span>') + '</span>'.length))].join(''))
}
const timedRow = (status: 'in_progress' | 'blocked'): ChecklistItem => makeItem({ id: 'a', status, startedAt: '2026-12-04T10:00:00Z', timeBox: { kind: 'duration', minutes: 15 } })
// The markup of each element the tick is described by, from its id to the next element that carries an id.
const describedElements = (html: string): string[] =>
  (/aria-describedby="([^"]+)"/.exec(tickTag(html))?.[1]?.split(' ') ?? []).map((id) => new RegExp(`id="${id}"[^>]*>.*?(?=id="|$)`, 's').exec(html)?.[0] ?? '')

describe('ChecklistRow assignee', () => {
  it('a_step_assigned_to_the_open_session_says_Yours_in_text_the_tick_is_described_by', () => {
    const html = render(makeItem({ id: 'a', owner: 'agent', assignee: 's1' }), { assigneeName: 'Priya Shah' })
    const yoursId = /id="([^"]+)" data-slot="assigned-to-open-session"/.exec(html)?.[1]
    expect(yoursId).toBeDefined()
    expect(markupText(html)).toContain('Yours')
    expect(tickTag(html)).toContain(yoursId ?? 'missing')
  })

  it('a_step_assigned_to_another_session_shows_its_name_and_no_Yours_marker', () => {
    const html = render(makeItem({ id: 'a', owner: 'agent', assignee: 'm2' }), { assigneeName: 'Priya Shah' })
    expect(html).not.toContain('assigned-to-open-session')
    expect(html).toMatch(/data-slot="assignee-name"[^>]*>Priya Shah</)
  })

  it('an_unassigned_step_shows_neither', () => {
    const html = render(makeItem({ id: 'a', owner: 'agent' }))
    expect(html).not.toContain('assigned-to-open-session')
    expect(html).not.toContain('assignee-name')
  })

  it('an_assigned_step_keeps_its_tick_enabled_because_no_control_follows_assignee', () => {
    expect(tickTag(render(makeItem({ id: 'a', owner: 'human', assignee: 'm2' }), { assigneeName: 'Priya Shah' }))).toContain('aria-disabled="false"')
  })

  it('the_Yours_chip_refuses_to_shrink_so_it_never_overlaps_the_assignee_avatar', () => {
    const html = render(makeItem({ id: 'a', owner: 'either', assignee: 's1' }), { assigneeName: 'frosty-stork', isNext: true })
    const chipTag = /<[^>]*data-slot="assigned-to-open-session"[^>]*>/.exec(html)?.[0] ?? ''
    const classes = (/class="([^"]*)"/.exec(chipTag)?.[1] ?? '').split(/\s+/)
    expect(classes).toContain('shrink-0')
  })

  it('the_owner_cluster_wraps_so_Yours_and_Next_drop_to_a_second_line_instead_of_overlapping_the_avatar', () => {
    // Mutation: drop flex-wrap from the cluster span and Yours and Next squeeze onto the avatar's line.
    const html = render(makeItem({ id: 'a', owner: 'either', assignee: 's1' }), { assigneeName: 'frosty-stork', isNext: true })
    const clusterTag = /<span[^>]*>(?=<div[^>]*data-slot="owner-avatar")/.exec(html)?.[0] ?? ''
    expect(clusterTag).not.toBe('')
    expect((/class="([^"]*)"/.exec(clusterTag)?.[1] ?? '').split(/\s+/)).toContain('flex-wrap')
  })

  it('the_Next_badge_refuses_to_shrink_so_it_never_overlaps_the_avatar', () => {
    const html = render(makeItem({ id: 'a', owner: 'either', assignee: 's1' }), { assigneeName: 'frosty-stork', isNext: true })
    const badgeTag = /<[^>]*data-slot="next-badge"[^>]*>/.exec(html)?.[0] ?? ''
    expect(badgeTag).not.toBe('')
    expect((/class="([^"]*)"/.exec(badgeTag)?.[1] ?? '').split(/\s+/)).toContain('shrink-0')
  })

  it('a_long_assignee_name_stays_whole_in_the_rows_accessible_name', () => {
    const html = render(makeItem({ id: 'a', owner: 'either', assignee: 's1' }), { assigneeName: 'frosty-stork-of-the-north-marsh' })
    expect(html).toContain('aria-label="Shared, assigned to frosty-stork-of-the-north-marsh"')
  })
})

describe('ChecklistRow', () => {
  it('tick_labelled_by_the_number_then_the_item_text', () => {
    const html = render(makeItem({ id: 'i3', text: 'Write the spec' }))
    const [numberId, textId] = /aria-labelledby="([^"]+)"/.exec(tickTag(html))?.[1]?.split(' ') ?? []
    expect(numberId).toBeDefined()
    expect(textId).toBeDefined()
    expect(new RegExp(`id="${numberId}"[^>]*>#i3<`).test(html)).toBe(true)
    expect(new RegExp(`id="${textId}"[^>]*>Write the spec<`).test(html)).toBe(true)
  })

  it('shows_the_item_id_as_a_muted_number_before_the_text', () => {
    const html = render(makeItem({ id: 'i3', text: 'Write the spec' }))
    expect(html).toMatch(/id="[^"]*" data-checklist-number="true" class="[^"]*text-muted-foreground[^"]*">#i3<\/span><span[^>]*>Write the spec</)
  })

  it('a_complete_row_gets_the_success_tone_check_and_an_upcoming_one_none', () => {
    expect(render(makeItem({ id: 'a', status: 'complete' }))).toContain('text-severity-success')
    expect(render(makeItem({ id: 'a', status: 'upcoming' }))).not.toContain('text-severity-success')
  })

  it('tick_has_a_24px_target_around_a_16px_box', () => {
    const html = render(makeItem({ id: 'a' }))
    expect(html).toContain('size-6')
    expect(tickTag(html)).toContain('size-4')
    expect(tickTag(html)).toContain('after:-inset-1')
  })

  it('pending_is_aria_disabled_not_disabled', () => {
    const tag = tickTag(render(makeItem({ id: 'a' }), { pending: true }))
    expect(tag).toContain('aria-disabled="true"')
    expect(tag).toContain('aria-busy="true"')
    expect(tag).not.toMatch(/\sdisabled(=|\s|>)/)
  })

  it('pending_keeps_focus_on_tick', () => {
    const html = render(makeItem({ id: 'a' }), { pending: true })
    expect(tickTag(html)).not.toBe('')
    expect(html).toMatch(/<button[^>]*role="checkbox"[^>]*>(?:(?!<\/button>).)*animate-spin/)
  })

  it('idle_tick_is_enabled_and_not_busy', () => {
    const tag = tickTag(render(makeItem({ id: 'a' })))
    expect(tag).toContain('aria-disabled="false"')
    expect(tag).not.toContain('aria-busy="true"')
  })

  it('the_computed_next_row_has_aria_current_step_and_a_text_badge_a_stored_next_alone_does_not', () => {
    const holder = render(makeItem({ id: 'a', status: 'upcoming' }), { isNext: true })
    expect(holder).toMatch(/<li[^>]*aria-current="step"/)
    expect(markupText(holder)).toContain('Next')
    expect(holder).toMatch(/data-slot="next-badge"[^>]*><svg[^>]*lucide-circle-arrow-right/)
    const storedOnly = render(makeItem({ id: 'a', status: 'next' }))
    expect(storedOnly).not.toContain('aria-current')
    expect(markupText(storedOnly)).not.toContain('Next')
    expect(storedOnly).not.toContain('lucide-circle-arrow-right')
  })

  it('every_row_names_its_owner_to_assistive_tech_in_the_ticks_description', () => {
    for (const [owner, label] of [['human', 'Human'], ['agent', 'Agent'], ['either', 'Shared']] as const) {
      const html = render(makeItem({ id: 'a', owner }))
      const ownerId = /aria-describedby="([^"\s]+)/.exec(tickTag(html))?.[1] ?? ''
      expect(html).toMatch(new RegExp(`id="${ownerId}"[^>]*aria-label="${label}"`))
    }
  })

  it('status_word_visible_for_blocked_and_screen_reader_only_for_complete', () => {
    expect(render(makeItem({ id: 'a', status: 'blocked' }))).toMatch(/<span>Blocked<\/span>/)
    expect(render(makeItem({ id: 'a', status: 'complete', completedBy: 'agent' }))).toMatch(/<span class="sr-only">Complete<\/span>/)
  })

  it('an_in_progress_row_without_a_time_box_still_shows_the_status_word', () => {
    const html = render(makeItem({ id: 'a', status: 'in_progress' }))
    expect(html).not.toContain('data-slot="checklist-time-chip"')
    expect(html).toMatch(/<span>In progress<\/span>/)
  })

  it('an_in_progress_row_with_a_time_chip_drops_the_status_word_from_the_rail', () => {
    const html = render(timedRow('in_progress'))
    expect(html).toContain('data-slot="checklist-time-chip"')
    expect(visibleTextOf(html)).not.toContain('In progress')
  })

  it('an_in_progress_row_with_a_time_chip_still_announces_in_progress_through_the_ticks_description', () => {
    const html = render(timedRow('in_progress'))
    expect(html).toMatch(/<span class="sr-only">In progress<\/span>/)
    expect(describedElements(html).some((element) => /<svg[^>]*>.*<\/svg><span class="sr-only">In progress<\/span>/.test(element))).toBe(true)
  })

  // A box that cannot produce a due instant says nothing about time, so no chip renders and the word must stay visible.
  it.each<[string, ChecklistItem['timeBox']]>([
    ['a_window_box_whose_end_is_not_a_date', { kind: 'window', start: '2026-12-04T10:00:00Z', end: 'not a date' }],
    ['a_due_box_whose_time_is_not_a_date', { kind: 'due', at: 'not a date' }]
  ])('an_in_progress_row_with_%s_renders_no_chip_so_the_word_In_progress_stays_visible', (_name, timeBox) => {
    const html = render(makeItem({ id: 'a', status: 'in_progress', startedAt: '2026-12-04T10:00:00Z', timeBox }))
    expect(html).not.toContain('data-slot="checklist-time-chip"')
    expect(visibleTextOf(html)).toContain('In progress')
    expect(describedElements(html).some((element) => element.includes('<span>In progress</span>'))).toBe(true)
  })

  it('a_blocked_row_with_a_time_chip_keeps_the_word_Blocked_visible_and_announced', () => {
    const html = render(timedRow('blocked'))
    expect(html).toContain('data-slot="checklist-time-chip"')
    expect(visibleTextOf(html)).toContain('Blocked')
    expect(describedElements(html).some((element) => element.includes('<span>Blocked</span>'))).toBe(true)
  })

  it.each(['in_progress', 'blocked'] as const)('every_id_the_tick_is_described_by_exists_when_a_%s_row_has_a_time_chip', (status) => {
    const html = render(timedRow(status))
    const ids = /aria-describedby="([^"]+)"/.exec(tickTag(html))?.[1]?.split(' ') ?? []
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) expect(html).toContain(`id="${id}"`)
  })

  it('an_untimed_row_shows_its_status_word_and_the_tick_is_described_by_it', () => {
    for (const [status, word] of [['in_progress', 'In progress'], ['blocked', 'Blocked']] as const) {
      const html = render(makeItem({ id: 'a', status }))
      expect(visibleTextOf(html)).toContain(word)
      expect(html).not.toContain(`<span class="sr-only">${word}</span>`)
      expect(describedElements(html).some((element) => element.includes(`<span>${word}</span>`))).toBe(true)
    }
  })

  it('completed_by_visible', () => {
    expect(markupText(render(makeItem({ id: 'a', status: 'complete', completedBy: 'agent' })))).toContain('Completed by the agent')
    expect(markupText(render(makeItem({ id: 'a', status: 'complete', completedBy: 'developer' })))).toContain('Completed by you')
    expect(markupText(render(makeItem({ id: 'a', status: 'complete', updatedBy: 'developer' })))).toContain('Completed by you')
    expect(markupText(render(makeItem({ id: 'a', status: 'next' })))).not.toContain('Completed by')
  })

  it('value_set_shows_in_the_rail_and_the_value_itself_waits_for_the_form', () => {
    const html = render(makeItem({ id: 'a', requiresValue: true, value: 'line1\nline2' }))
    expect(html).toContain('aria-label="Value set for Item a"')
    expect(html).not.toContain('>Value: </span>')
  })

  it('the_rail_lists_only_what_applies_in_the_documented_order', () => {
    // Mutation: reorder the entries or show one that does not apply.
    const full = render(makeItem({ id: 'a', status: 'in_progress', startedAt: '2026-12-04T10:00:00Z', timeBox: { kind: 'duration', minutes: 15 }, dependsOn: ['b', 'c'], waitingOn: ['b'], value: 'x' }))
    const at = (word: string): number => full.indexOf(word)
    expect(at('Overdue')).toBeGreaterThan(-1)
    expect(at('Overdue')).toBeLessThan(at('>Waiting on #b<'))
    expect(at('>Waiting on #b<')).toBeLessThan(at('aria-label="Value set for'))
    expect(full).toContain('aria-label="Waiting on #b. 2 deps for Item a"')
    const plain = render(makeItem({ id: 'a' }))
    expect(plain).not.toContain('checklist-rail-metadata')
    expect(plain).not.toContain('checklist-rail-separator')
  })

  it('the_bell_follows_the_time_chip_and_precedes_the_dependency_toggle_in_the_rail', () => {
    // Mutation: swap the time chip and the bell.
    const html = render(makeItem({ id: 'a', status: 'in_progress', startedAt: '2026-12-04T10:00:00Z', timeBox: { kind: 'duration', minutes: 15 }, dependsOn: ['b', 'c'], waitingOn: ['b'] }))
    const chip = html.indexOf('Overdue')
    const bell = html.indexOf('data-slot="checklist-alarm-bell"')
    expect(chip).toBeGreaterThan(-1)
    expect(bell).toBeGreaterThan(chip)
    expect(bell).toBeLessThan(html.indexOf('2 deps'))
  })

  it('empty_value_shows_no_value_line', () => {
    expect(markupText(render(makeItem({ id: 'a', requiresValue: true, value: '' })))).not.toContain('Value:')
  })

  it('requires_value_tick_aria_disabled_with_reason', () => {
    const html = render(makeItem({ id: 'a', requiresValue: true }))
    const tag = tickTag(html)
    expect(tag).toContain('aria-disabled="true"')
    expect(tag).not.toMatch(/\sdisabled(=|\s|>)/)
    const describedBy = /aria-describedby="([^"]+)"/.exec(tag)?.[1]?.split(' ') ?? []
    expect(describedBy).toHaveLength(2)
    expect(html).toMatch(new RegExp(`id="${describedBy[1]}"[^>]*>This item needs a value before it can be ticked.<`))
  })

  it('tick_is_described_by_the_owner_the_visible_status_and_the_reason', () => {
    const html = render(makeItem({ id: 'a', status: 'blocked', requiresValue: true }))
    const ids = /aria-describedby="([^"]+)"/.exec(tickTag(html))?.[1]?.split(' ') ?? []
    expect(ids).toHaveLength(3)
    expect(html).toMatch(new RegExp(`id="${ids[1]}"[^>]*>.*Blocked`))
  })

  it('upcoming_row_renders_no_status_line', () => {
    const html = render(makeItem({ id: 'a', status: 'upcoming' }))
    expect(markupText(html)).not.toContain('Upcoming')
    expect(/aria-describedby="([^"]+)"/.exec(tickTag(html))?.[1]?.split(' ')).toHaveLength(1)
  })

  it('requires_value_with_value_shows_no_reason', () => {
    const html = render(makeItem({ id: 'a', requiresValue: true, value: 'abc' }))
    expect(html).not.toContain('needs a value')
    expect(tickTag(html)).toContain('aria-disabled="false"')
  })

  it('item_changed_is_a_quiet_notice_naming_the_new_status', () => {
    const html = render(makeItem({ id: 'a' }), { refusal: { code: 'item_changed', message: 'raw', op: 'tick', status: 'blocked' } })
    expect(html).toMatch(/<p[^>]*data-tone="notice"[^>]*role="status"[^>]*>The agent changed this item to blocked\. Tick again if you still want it\.<\/p>/)
  })

  it('item_changed_to_complete_does_not_ask_for_another_tick', () => {
    const html = render(makeItem({ id: 'a' }), { refusal: { code: 'item_changed', message: 'raw', op: 'tick', status: 'complete' } })
    expect(markupText(html)).toContain('The agent already marked this item complete.')
    expect(markupText(html)).not.toContain('Tick again')
  })

  it('other_refusal_shows_its_message_as_an_error', () => {
    expect(render(makeItem({ id: 'a' }), { refusal: { code: 'x', message: 'Not allowed', op: 'tick' } })).toMatch(/data-tone="error"[^>]*role="alert"[^>]*>/)
    expect(markupText(render(makeItem({ id: 'a' }), { refusal: { code: 'x', message: 'Not allowed', op: 'tick' } }))).toContain('Not allowed')
  })

  it('no_alert_without_a_refusal', () => {
    expect(render(makeItem({ id: 'a' }))).not.toContain('role="alert"')
  })

  it('text_rendered_as_plain_text', () => {
    const html = render(makeItem({ id: 'a', text: '<b>bold</b> & more' }))
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt; &amp; more')
    expect(html).not.toContain('<b>')
    expect(html).toMatch(/whitespace-pre-wrap break-words/)
  })

  it('no_step_wording', () => {
    const states = [
      render(makeItem({ id: 'a', status: 'next' })),
      render(makeItem({ id: 'a', requiresValue: true }), { refusal: { code: 'item_changed', message: 'm', op: 'tick', status: 'next' } }),
      render(makeItem({ id: 'a', status: 'complete', completedBy: 'agent', value: 'v' }), { pending: true })
    ]
    for (const html of states) expect(markupText(html)).not.toMatch(/\bsteps?\b/i)
  })
})

describe('ChecklistRow controls', () => {
  const html = (...items: ChecklistItem[]): string =>
    renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement('ol', null, ...items.map((item) => createElement(ChecklistRow, { ...ROW_DEFAULTS, key: item.id, item, pending: false, onTick: () => {} })))
      )
    )

  beforeEach(() => useChecklistDraftsStore.setState({ openDrawers: {}, drafts: {}, inFlight: {}, notes: {} }))

  it('controls_render_per_item', () => {
    const out = html(makeItem({ id: 'a' }), makeItem({ id: 'b' }))
    expect(out.match(/data-slot="checklist-item-controls"/g)).toHaveLength(2)
    expect(out.match(/Ask or provide a value/g)?.length).toBeGreaterThanOrEqual(2)
    expect(out).toContain('size-4')
    expect(out).toContain('after:-inset-1')
  })

  // Server rendering reads the store's initial state, so the open form itself is covered by the view and store tests.
  it('submitting_one_item_leaves_other_items_untouched', () => {
    const a = draftKey({ sessionId: 's1', checklistId: 'p1', itemId: 'a' })
    const b = draftKey({ sessionId: 's1', checklistId: 'p1', itemId: 'b' })
    const store = useChecklistDraftsStore.getState()
    store.openDrawer(a, 'askValue', 'trigger-a')
    store.setText(a, 'which file?')
    store.beginSend(a)
    expect(a).not.toBe(b)
    expect(selectItemDraft(useChecklistDraftsStore.getState(), b)).toBeUndefined()
    expect(useChecklistDraftsStore.getState().inFlight[b]).toBeUndefined()
    const out = html(makeItem({ id: 'a' }), makeItem({ id: 'b' }))
    // No drawer is open, so no trigger controls anything; each row still has its own dependencies trigger.
    expect(out).not.toContain('aria-controls=')
    expect(out.match(/aria-label="Depends on for /g)).toHaveLength(2)
    expect(out).not.toContain('-do-hint')
  })
})

describe('ChecklistRow memo comparator', () => {
  type Props = Parameters<typeof ChecklistRow>[0]
  // React's memo type does not expose its comparator, but the memo object carries it.
  const compare = (ChecklistRow as unknown as { compare: (a: Props, b: Props) => boolean }).compare
  const onTick = (): void => {}
  const base: Props = { ...ROW_DEFAULTS, item: makeItem({ id: 'a', rev: 1 }), pending: false, onTick, refusal: undefined }

  it('same_rev_pending_refusal_and_onTick_skip_the_render', () => {
    expect(compare(base, { ...base, item: { ...base.item } })).toBe(true)
  })

  it.each([
    ['rev', { item: makeItem({ id: 'a', rev: 2 }) }],
    ['pending', { pending: true }],
    ['refusal', { refusal: { code: 'item_changed', message: 'm', op: 'tick' as const } }],
    ['onTick', { onTick: () => {} }],
    ['sessionId', { sessionId: 's2' }],
    ['checklistId', { checklistId: 'p2' }],
    ['agentRunning', { agentRunning: false }],
    ['assigneeName', { assigneeName: 'Priya Shah' }],
    ['isNext', { isNext: true }],
    ['waitingOn', { item: makeItem({ id: 'a', rev: 1, dependsOn: ['b'], waitingOn: ['b'] }) }]
  ])('a_changed_%s_re_renders', (_name, change) => {
    expect(compare(base, { ...base, ...change })).toBe(false)
  })
})

describe('ChecklistRow focus fallback', () => {
  it('the_row_shows_a_visible_inset_ring_when_it_is_the_focus_target', () => {
    const li = /<li[^>]*>/.exec(render(makeItem({ id: 'a' })))?.[0] ?? ''
    expect(li).toContain('focus-visible:ring-inset')
    expect(li).toContain('focus-visible:ring-ring')
  })
})

describe('ChecklistRow polish', () => {
  const titleClasses = (html: string): string[] => {
    const classes = /id="[^"]*-text"[^>]*class="([^"]*)"/.exec(html)?.[1]
    expect(classes, 'the row title element was not found').toBeDefined()
    return (classes ?? '').split(/\s+/)
  }
  const waitingRow = (status: ChecklistItem['status']): ChecklistItem => makeItem({ id: 'a', status, dependsOn: ['b'], waitingOn: ['b'] })

  it('the_computed_next_row_has_the_resting_fill_and_an_accent_chip_that_still_says_Next', () => {
    // Mutation: drop the fill, the chip colour, the word or aria-current.
    const html = render(makeItem({ id: 'a', status: 'upcoming' }), { isNext: true })
    const li = /<li[^>]*>/.exec(html)?.[0] ?? ''
    expect(li).toContain('bg-checklist-next-bg')
    expect(li).toContain('aria-current="step"')
    expect(li).toContain('forced-colors:border')
    const chip = /<span[^>]*data-slot="next-badge"[^>]*>/.exec(html)?.[0] ?? ''
    expect(chip).toContain('text-accent-text')
    const badge = /<span[^>]*data-slot="next-badge"[^>]*>[\s\S]*?<\/span>/.exec(html)?.[0] ?? ''
    expect(visibleTextOf(badge)).toContain('Next')
    expect(/<li[^>]*>/.exec(render(makeItem({ id: 'a', status: 'upcoming' })))?.[0]).not.toContain('bg-checklist-next-bg')
  })

  it('a_card_is_spaced_by_a_gap_not_a_divider', () => {
    // Mutation: swap the gap for a divider.
    const li = /<li[^>]*>/.exec(render(makeItem({ id: 'a' })))?.[0] ?? ''
    expect(li).toContain('mb-2')
    expect(li).toContain('last:mb-0')
    expect(li).not.toMatch(/\bborder-b\b|\bdivide-/)
  })

  it('an_upcoming_row_with_open_dependencies_mutes_its_title_and_says_Waiting_on_in_text', () => {
    const html = render(waitingRow('upcoming'))
    expect(titleClasses(html)).toContain('text-muted-foreground')
    expect(visibleTextOf(html)).toContain('Waiting on #b')
    expect(html).not.toContain('line-through')
    expect(titleClasses(html).some((token) => token.includes('opacity'))).toBe(false)
    expect(/<li[^>]*>/.exec(html)?.[0]).not.toContain('opacity')
    expect(tickTag(html)).toContain('aria-disabled="false"')
  })

  it('an_upcoming_row_with_no_open_dependency_keeps_a_bright_title', () => {
    expect(titleClasses(render(makeItem({ id: 'a', status: 'upcoming', dependsOn: ['b'], waitingOn: [] })))).not.toContain('text-muted-foreground')
  })

  it('next_wins_over_waiting_and_in_progress_and_blocked_rows_stay_bright', () => {
    // Mutation: mute by waitingOn alone; a Next row Rust still lists as waiting would dim.
    expect(titleClasses(render(waitingRow('upcoming'), { isNext: true }))).not.toContain('text-muted-foreground')
    for (const status of ['in_progress', 'blocked'] as const) expect(titleClasses(render(waitingRow(status)))).not.toContain('text-muted-foreground')
  })

  it('a_complete_row_shows_the_green_circle_check_in_the_tick_with_the_box_back_on_hover_and_focus', () => {
    // Mutation: drop the hover or focus-visible swap, or keep the border at rest.
    const html = render(makeItem({ id: 'a', status: 'complete' }))
    const tick = tickTag(html)
    expect(tick).toContain('aria-checked="true"')
    expect(tick).toContain('aria-disabled="false"')
    // The done indicator's hover and focus swap reads this named group on the tick.
    expect(tick).toContain('group/checkbox-item')
    expect(tick).toContain('data-[state=checked]:border-transparent')
    expect(tick).toContain('data-[state=checked]:hover:border-muted-foreground')
    expect(tick).toContain('data-[state=checked]:focus-visible:border-muted-foreground')
    const indicator = /<span[^>]*data-slot="checkbox-done-indicator"[^>]*>.*?<\/span>/s.exec(html)?.[0] ?? ''
    expect(indicator).toContain('group-hover/checkbox-item:opacity-0')
    expect(indicator).toContain('group-focus-visible/checkbox-item:opacity-0')
    expect(indicator).toMatch(/<svg[^>]*class="[^"]*size-4[^"]*text-severity-success/)
  })

  it('an_open_row_has_no_done_indicator_and_a_complete_row_drops_the_duplicate_icon_beside_Completed_by', () => {
    expect(render(makeItem({ id: 'a', status: 'next' }))).not.toContain('checkbox-done-indicator')
    const html = render(makeItem({ id: 'a', status: 'complete', completedBy: 'agent' }))
    const status = /<span[^>]*id="[^"]*-status"[^>]*>.*?Completed by the agent/s.exec(html)?.[0] ?? ''
    expect(status).toContain('Completed by the agent')
    expect(status).not.toContain('<svg')
  })

  it('a_complete_tick_is_a_native_enabled_button_that_reopens_the_item_through_onTick', () => {
    // Radix turns Space or a click on a role=checkbox button into onCheckedChange, which the row wires to onTick; an aria-disabled tick would still reach the store, which then refuses.
    ticks.length = 0
    const onTick = vi.fn()
    const complete = makeItem({ id: 'a', status: 'complete', completedBy: 'developer' })
    const markup = renderToStaticMarkup(
      createElement(TooltipProvider, null, createElement('ol', null, createElement(ChecklistRow, { ...ROW_DEFAULTS, item: complete, pending: false, onTick })))
    )
    const tick = tickTag(markup)
    expect(tick).toMatch(/^<button type="button"/)
    expect(tick).not.toContain(' disabled')
    expect(tick).toContain('aria-disabled="false"')
    expect(ticks).toHaveLength(1)
    ticks[0]?.onCheckedChange?.(false)
    expect(onTick).toHaveBeenCalledExactlyOnceWith('a')
  })
})
