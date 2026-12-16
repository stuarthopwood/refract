// The repo has no jsdom and zustand's server render reads a store's initial state, so the drafts hook is wrapped to read live state.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as DraftsModule from '@/state/checklist-drafts'
import { draftKey, selectOpenDrawer, useChecklistDraftsStore, type DrawerKind } from '@/state/checklist-drafts'
import type { ChecklistItem } from '../../../../shared/checklist'
import { ChecklistRow } from './ChecklistRow'
import { makeItem } from './checklist-fixtures'
import { drawerId, drawerLabel, drawerTrigger, drawerTriggerId, type DrawerTriggerName } from './row-drawers'

type DraftsState = Parameters<Parameters<typeof useChecklistDraftsStore>[0]>[0]

vi.mock('@/state/checklist-drafts', async (importOriginal) => {
  const real = await importOriginal<typeof DraftsModule>()
  const live = Object.assign(<T>(selector: (state: DraftsState) => T): T => selector(real.useChecklistDraftsStore.getState()), real.useChecklistDraftsStore)
  return { ...real, useChecklistDraftsStore: live }
})

const timed = makeItem({ id: 'a', text: 'Write the spec', status: 'in_progress', timeBox: { kind: 'duration', minutes: 15 }, alarm: { on: true, warnMinutes: 5 }, dependsOn: ['b'], waitingOn: ['b'] })
const untimed = makeItem({ id: 'c', text: 'Plain step' })
const valued = makeItem({ id: 'v', text: 'Valued step', status: 'in_progress', value: 'x', timeBox: { kind: 'duration', minutes: 15 }, alarm: { on: true, warnMinutes: 5 }, dependsOn: ['b'] })
const other = makeItem({ id: 'b', text: 'Other step', dependsOn: ['a'] })

const keyOf = (itemId: string): string => draftKey({ sessionId: 's1', checklistId: 'p1', itemId })

const render = (...items: ChecklistItem[]): string =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement('ol', null, ...items.map((item) => createElement(ChecklistRow, { key: item.id, item, sessionId: 's1', checklistId: 'p1', agentRunning: true, isNext: false, agentName: 'Refract', pending: false, onTick: () => {} })))
    )
  )

const regions = (html: string): string[] => [...html.matchAll(/<div[^>]*role="region"[^>]*>/g)].map((match) => match[0])
const attr = (tag: string, name: string): string | undefined => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]
const opening = (html: string, id: string): string => new RegExp(`<button[^>]*\\sid="${id}"[^>]*>`).exec(html)?.[0] ?? ''

const open = (itemId: string, kind: 'schedule' | 'deps' | 'askValue', trigger: string): void => useChecklistDraftsStore.getState().openDrawer(keyOf(itemId), kind, trigger)

describe('Checklist row drawers', () => {
  beforeEach(() => useChecklistDraftsStore.setState({ openDrawers: {}, drafts: {}, inFlight: {}, notes: {} }))

  // Between them the three rows show every control that opens a drawer: the untimed one the Schedule button, the valued one the Value set control.
  const rows = [
    { item: timed, triggers: ['chip', 'bell', 'deps', 'ask'] },
    { item: untimed, triggers: ['schedule', 'ask'] },
    { item: valued, triggers: ['chip', 'bell', 'deps', 'ask', 'valueSet'] }
  ] as const
  const kindOf: Record<DrawerTriggerName, DrawerKind> = { chip: 'schedule', bell: 'schedule', schedule: 'schedule', deps: 'deps', ask: 'askValue', valueSet: 'askValue' }

  it('a_row_with_nothing_open_renders_no_drawer_and_every_trigger_reports_collapsed', () => {
    for (const { item, triggers } of rows) {
      const html = render(item)
      expect(regions(html)).toEqual([])
      for (const name of triggers) {
        const trigger = opening(html, drawerTriggerId(name, item.id))
        expect(trigger, name).not.toBe('')
        expect(attr(trigger, 'aria-expanded'), name).toBe('false')
        expect(attr(trigger, 'aria-controls'), name).toBeUndefined()
      }
    }
  })

  it.each([
    ['schedule', 'chip', 'Schedule and reminder for Write the spec'],
    ['deps', 'deps', 'Dependencies for Write the spec'],
    ['askValue', 'ask', 'Ask or provide a value for Write the spec']
  ] as const)('the_%s_drawer_is_the_only_one_rendered_and_names_its_step', (kind, trigger, label) => {
    open('a', kind, drawerTriggerId(trigger, 'a'))
    const found = regions(render(timed))
    expect(found).toHaveLength(1)
    expect(attr(found[0] ?? '', 'id')).toBe(drawerId(kind, 'a'))
    expect(attr(found[0] ?? '', 'aria-label')).toBe(label)
    expect(label).toBe(drawerLabel(kind, 'Write the spec'))
  })

  it('opening_dependencies_after_schedule_on_the_same_row_leaves_only_dependencies', () => {
    open('a', 'schedule', drawerTriggerId('chip', 'a'))
    open('a', 'deps', drawerTriggerId('deps', 'a'))
    const found = regions(render(timed))
    expect(found).toHaveLength(1)
    expect(attr(found[0] ?? '', 'id')).toBe(drawerId('deps', 'a'))
  })

  it('opening_a_drawer_on_one_row_leaves_another_rows_drawer_open', () => {
    open('a', 'schedule', drawerTriggerId('bell', 'a'))
    open('b', 'deps', drawerTriggerId('deps', 'b'))
    expect(selectOpenDrawer(useChecklistDraftsStore.getState(), keyOf('a'))?.kind).toBe('schedule')
    const ids = regions(render(timed, other)).map((region) => attr(region, 'id'))
    expect(ids).toEqual([drawerId('schedule', 'a'), drawerId('deps', 'b')])
  })

  it.each(['schedule', 'deps', 'askValue'] as const)('with_%s_open_every_trigger_of_that_kind_is_expanded_and_controls_the_existing_drawer_and_no_other_is', (kind) => {
    for (const { item, triggers } of rows) {
      const opener = triggers.find((name) => kindOf[name] === kind)
      if (opener === undefined) continue
      useChecklistDraftsStore.setState({ openDrawers: {} })
      open(item.id, kind, drawerTriggerId(opener, item.id))
      const html = render(item)
      for (const name of triggers) {
        const trigger = opening(html, drawerTriggerId(name, item.id))
        const label = `${item.id} ${name}`
        if (kindOf[name] !== kind) {
          expect(attr(trigger, 'aria-expanded'), label).toBe('false')
          expect(attr(trigger, 'aria-controls'), label).toBeUndefined()
          continue
        }
        expect(attr(trigger, 'aria-expanded'), label).toBe('true')
        expect(attr(trigger, 'aria-controls'), label).toBe(drawerId(kind, item.id))
      }
      expect(html, item.id).toContain(`id="${drawerId(kind, item.id)}"`)
    }
  })

  it('the_schedule_drawer_remembers_whether_the_chip_the_bell_or_the_schedule_button_opened_it', () => {
    const cases = [
      [timed, 'chip'],
      [timed, 'bell'],
      [untimed, 'schedule']
    ] as const
    for (const [item, name] of cases) {
      useChecklistDraftsStore.setState({ openDrawers: {} })
      const trigger = opening(render(item), drawerTriggerId(name, item.id))
      expect(trigger, name).not.toBe('')
      // Pressing the trigger runs its own onOpen, so what the store remembers is whatever id the markup carries.
      open(item.id, 'schedule', attr(trigger, 'id') ?? '')
      expect(selectOpenDrawer(useChecklistDraftsStore.getState(), keyOf(item.id))?.triggerId).toBe(drawerTriggerId(name, item.id))
      const html = render(item)
      expect(attr(opening(html, drawerTriggerId(name, item.id)), 'aria-expanded')).toBe('true')
      expect(regions(html)).toHaveLength(1)
    }
  })

  it('the_schedule_button_exists_only_on_a_row_without_a_time_box', () => {
    const html = render(untimed)
    expect(opening(html, drawerTriggerId('schedule', 'c'))).toContain('aria-label="Schedule for Plain step"')
    expect(render(timed)).not.toContain('aria-label="Schedule for Write the spec"')
  })

  it('the_chip_the_bell_and_the_deps_trigger_are_named_for_their_step', () => {
    const html = render(timed)
    expect(opening(html, drawerTriggerId('bell', 'a'))).toContain('aria-label="Bell on, schedule for Write the spec"')
    expect(html).toContain('schedule for Write the spec</span>')
    expect(opening(html, drawerTriggerId('deps', 'a'))).toMatch(/aria-label="(Waiting on #[^".]*\. )?1 dep for Write the spec/)
  })

  it.each([
    ['schedule', 'chip'],
    ['schedule', 'bell'],
    ['schedule', 'schedule'],
    ['deps', 'deps'],
    ['askValue', 'ask'],
    ['askValue', 'valueSet']
  ] as const)('pressing_the_%s_drawer_%s_trigger_opens_its_kind_and_hands_the_store_its_own_id', (kind, name) => {
    const open = vi.fn()
    drawerTrigger({ kind, name, itemId: 'a', openKind: null, open }).onOpen()
    expect(open).toHaveBeenCalledExactlyOnceWith(kind, drawerTriggerId(name, 'a'))
  })
})
