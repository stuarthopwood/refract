// No jsdom: the row renders to a string for the DOM facts (order, roles, checked state, tab stops), while the drawer's own
// components run with their hooks replaced by a tiny runtime so a segment's real focus handler can change the draft that Save reads.
import type * as React from 'react'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as DraftsModule from '@/state/checklist-drafts'
import { draftKey, useChecklistDraftsStore } from '@/state/checklist-drafts'
import type * as ChecklistStoreModule from '@/state/checklist-store'
import { useChecklistStore } from '@/state/checklist-store'
import type * as SessionsModule from '@/state/sessions-store'
import type * as ClockModule from '@/state/checklist-clock'
import type { ChecklistItem } from '../../../../shared/checklist'
import { focusFirstControl } from './ChecklistDrawer'
import { ChecklistItemControls } from './ChecklistItemControls'
import { ChecklistRow } from './ChecklistRow'
import { ScheduleDrawer } from './ScheduleDrawer'
import { makeItem } from './checklist-fixtures'
import { drawerId, drawerTriggerId, type DrawerTriggerName } from './row-drawers'

const runtime = vi.hoisted(() => ({ active: false, cells: [] as unknown[], cursor: 0, context: undefined as unknown }))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof React>()
  const cellAt = (initial: () => unknown): number => {
    const index = runtime.cursor++
    if (!(index in runtime.cells)) runtime.cells[index] = initial()
    return index
  }
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (!runtime.active) return actual.useState(initial as never)
      const index = cellAt(() => (typeof initial === 'function' ? (initial as () => unknown)() : initial))
      const set = (next: unknown): void => {
        runtime.cells[index] = typeof next === 'function' ? (next as (current: unknown) => unknown)(runtime.cells[index]) : next
      }
      return [runtime.cells[index], set]
    },
    useRef: (initial: unknown) => (runtime.active ? runtime.cells[cellAt(() => ({ current: initial }))] : actual.useRef(initial as never)),
    useEffect: (...args: Parameters<typeof actual.useEffect>) => {
      if (!runtime.active) actual.useEffect(...args)
    },
    useCallback: (fn: unknown, deps: unknown) => (runtime.active ? fn : actual.useCallback(fn as never, deps as never)),
    useId: () => (runtime.active ? ':r:' : actual.useId()),
    useContext: (context: unknown) => (runtime.active ? runtime.context : actual.useContext(context as never))
  }
})

// zustand's server snapshot is the initial state, so each store hook reads live state instead.
vi.mock('@/state/checklist-drafts', async (importOriginal) => {
  const real = await importOriginal<typeof DraftsModule>()
  const live = Object.assign((selector: Parameters<typeof real.useChecklistDraftsStore>[0]) => selector(real.useChecklistDraftsStore.getState()), real.useChecklistDraftsStore)
  return { ...real, useChecklistDraftsStore: live }
})
vi.mock('@/state/checklist-store', async (importOriginal) => {
  const real = await importOriginal<typeof ChecklistStoreModule>()
  const live = Object.assign((selector: Parameters<typeof real.useChecklistStore>[0]) => selector(real.useChecklistStore.getState()), real.useChecklistStore)
  return { ...real, useChecklistStore: live }
})
vi.mock('@/state/checklist-clock', async (importOriginal) => {
  const real = await importOriginal<typeof ClockModule>()
  const live = Object.assign((selector: Parameters<typeof real.useChecklistClockStore>[0]) => selector(real.useChecklistClockStore.getState()), real.useChecklistClockStore)
  return { ...real, useChecklistClockStore: live }
})
vi.mock('@/state/sessions-store', async (importOriginal) => {
  const real = await importOriginal<typeof SessionsModule>()
  const live = Object.assign((selector: Parameters<typeof real.useSessionsStore>[0]) => selector(real.useSessionsStore.getState()), real.useSessionsStore)
  return { ...real, useSessionsStore: live }
})

type Props = Record<string, unknown>

/** The drawer's own components; everything else (Radix, inputs, the Save button) stays an opaque element. */
const EXPANDED: Record<string, true | undefined> = { ScheduleDrawer: true, TimeBoxFieldsView: true, ToggleGroup: true, SegmentedToggleGroup: true, ToggleGroupItem: true }

const walk = (node: ReactNode, out: ReactElement<Props>[]): ReactElement<Props>[] => {
  if (Array.isArray(node)) {
    for (const child of node) walk(child as ReactNode, out)
    return out
  }
  if (!isValidElement<Props>(node)) return out
  out.push(node)
  if (typeof node.type === 'function') {
    if (EXPANDED[node.type.name]) walk((node.type as (props: Props) => ReactNode)(node.props), out)
    return out
  }
  if (typeof node.type === 'object' && node.type !== null && '_currentValue' in node.type) runtime.context = node.props.value
  return walk(node.props.children as ReactNode, out)
}

const rerender = (element: ReactElement): ReactElement<Props>[] => {
  runtime.cursor = 0
  return walk(element, [])
}

interface Fake {
  tag: string
  attrs: Record<string, string>
  value?: string
  focus: () => void
}

const attrsOf = (source: string): Record<string, string> => Object.fromEntries([...source.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map((match) => [match[1] ?? '', match[2] ?? '']))
const fakesIn = (markup: string): Fake[] => [...markup.matchAll(/<(button|input|select|textarea|a)\b([^>]*)>/g)].map((match) => ({ tag: match[1] ?? '', attrs: attrsOf(match[2] ?? ''), focus: () => {} }))

// Just the selector grammar the drawer's focus code uses: a tag, [attr] / [attr="v"] and :not(...) of those or :disabled.
const matches = (fake: Fake, selector: string): boolean =>
  selector.split(', ').some((part) => {
    const tag = /^[a-z]+/.exec(part)?.[0]
    if (tag !== undefined && fake.tag !== tag) return false
    return [...part.slice(tag?.length ?? 0).matchAll(/(:not\()?(\[[^\]]+\]|:disabled)\)?/g)].every(([, negated, condition = '']) => {
      const [name = '', value] = condition === ':disabled' ? ['disabled'] : /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(condition)?.slice(1) ?? []
      const holds = value === undefined ? name in fake.attrs : fake.attrs[name] === value
      return negated === undefined ? holds : !holds
    })
  })

const KINDS = ['none', 'duration', 'due', 'window']
const ITEM_ID = 'a'
const KEY = draftKey({ sessionId: 's1', checklistId: 'p1', itemId: ITEM_ID })
const timed = makeItem({ id: ITEM_ID, text: 'Write the spec', timeBox: { kind: 'duration', minutes: 15 }, alarm: { on: true, warnMinutes: 5 } })
const untimed = makeItem({ id: ITEM_ID, text: 'Write the spec' })

// Real React renders the row; the hook replacements only apply while a test walks the drawer's own components.
const rowMarkup = (item: ChecklistItem): string => {
  runtime.active = false
  try {
    return renderToStaticMarkup(createElement(TooltipProvider, null, createElement('ol', null, createElement(ChecklistRow, { item, sessionId: 's1', checklistId: 'p1', agentRunning: true, isNext: false, agentName: 'Refract', pending: false, onTick: () => {} }))))
  } finally {
    runtime.active = true
  }
}

/** The browser around an open Schedule drawer: its controls in DOM order, the segments carrying their real handlers, and focus() firing them with the previously focused element as relatedTarget. */
const openSchedule = (item: ChecklistItem, trigger: DrawerTriggerName) => {
  const triggerId = drawerTriggerId(trigger, item.id)
  useChecklistDraftsStore.getState().openDrawer(KEY, 'schedule', triggerId)
  const markup = rowMarkup(item)
  const regionAt = markup.indexOf(`id="${drawerId('schedule', item.id)}"`)
  expect(regionAt, 'the schedule drawer is rendered').toBeGreaterThan(-1)
  const opener = fakesIn(markup.slice(0, regionAt)).find((fake) => fake.attrs.id === triggerId)
  expect(opener, `the ${trigger} trigger is rendered`).toBeDefined()
  expect(opener?.attrs['aria-expanded']).toBe('true')

  const drawerElement = createElement(ScheduleDrawer, { sessionId: 's1', checklistId: 'p1', item })
  const handlers = rerender(drawerElement).filter((element) => element.props['data-slot'] === 'toggle-group-item')
  const controls = fakesIn(markup.slice(regionAt))
  const segments = controls.filter((fake) => fake.attrs.role === 'radio')
  expect(segments.map((_, index) => handlers[index]?.props.value)).toEqual(KINDS)

  const state = { active: opener as Fake }
  const group = { contains: (other: unknown) => segments.includes(other as Fake) }
  segments.forEach((segment, index) => {
    segment.value = handlers[index]?.props.value as string
    segment.focus = () => {
      const from = state.active
      state.active = segment
      const event = { currentTarget: { closest: () => group }, relatedTarget: from }
      ;(handlers[index]?.props.onFocus as (event: unknown) => void)(event)
    }
  })
  for (const control of controls) if (control.tag !== 'button' || control.attrs.role !== 'radio') control.focus = () => void (state.active = control)

  const container = { querySelector: (selector: string) => controls.find((control) => matches(control, selector)) ?? null }
  const save = (): void => {
    const button = rerender(drawerElement).find((element) => element.props.children === 'Save')
    ;(button?.props.onClick as () => void)()
  }
  return { container, segments, save, focused: () => state.active }
}

describe('Schedule drawer opening focus never changes the time box', () => {
  const original = useChecklistStore.getState().setTimeBox
  const setTimeBox = vi.fn(() => Promise.resolve())

  beforeEach(() => {
    runtime.cells = []
    runtime.active = true
    useChecklistDraftsStore.setState({ openDrawers: {}, drafts: {}, inFlight: {}, notes: {} })
    useChecklistStore.setState({ setTimeBox })
    setTimeBox.mockClear()
  })
  afterEach(() => {
    runtime.active = false
    useChecklistStore.setState({ setTimeBox: original })
  })

  // Round 2: the first segment (None) took focus on open and select-on-focus chose it, so Save cleared the time box.
  it.each([
    ['the time chip', timed, 'chip', 'duration', { timeBox: { kind: 'duration', minutes: 15 }, alarm: { on: true, warnMinutes: 5 } }],
    ['the bell', timed, 'bell', 'duration', { timeBox: { kind: 'duration', minutes: 15 }, alarm: { on: true, warnMinutes: 5 } }],
    ['the Schedule button', untimed, 'schedule', 'none', { timeBox: { kind: 'none' } }]
  ] as const)('opened_from_%s_focus_lands_on_the_checked_segment_and_save_sends_the_unchanged_box', (_name, item, trigger, checkedKind, expected) => {
    const { container, segments, save, focused } = openSchedule(item, trigger)
    focusFirstControl(container)
    expect(focused()).toBe(segments.find((segment) => segment.value === checkedKind))
    expect(focused().attrs['aria-checked']).toBe('true')
    save()
    expect(setTimeBox).toHaveBeenCalledExactlyOnceWith('s1', ITEM_ID, expected)
  })

  it('moving_focus_to_a_sibling_segment_with_the_keyboard_selects_it_and_save_sends_that_choice', () => {
    const { container, segments, save } = openSchedule(timed, 'chip')
    focusFirstControl(container)
    segments.find((segment) => segment.value === 'none')?.focus()
    save()
    expect(setTimeBox).toHaveBeenCalledExactlyOnceWith('s1', ITEM_ID, { timeBox: { kind: 'none' } })
  })
})

describe('the drawer key', () => {
  beforeEach(() => {
    runtime.cells = []
    runtime.active = true
    useChecklistDraftsStore.setState({ openDrawers: {}, drafts: {}, inFlight: {}, notes: {} })
  })
  afterEach(() => {
    runtime.active = false
  })

  const open = (kind: 'schedule' | 'deps'): void => useChecklistDraftsStore.getState().openDrawer(KEY, kind, drawerTriggerId(kind === 'schedule' ? 'chip' : 'deps', ITEM_ID))
  const drawerKey = (): string | null => {
    runtime.cursor = 0
    const view = ChecklistItemControls({ sessionId: 's1', checklistId: 'p1', item: timed, agentRunning: true }) as ReactElement<Props>
    return (view.props.drawer as ReactElement | undefined)?.key ?? null
  }

  // A shared position would keep one mounted shell when Schedule swaps to Dependencies, so its on-open focus would not run again.
  it('swapping_schedule_for_dependencies_gives_the_shell_a_new_key_so_it_remounts_and_refocuses', () => {
    open('schedule')
    const schedule = drawerKey()
    open('deps')
    const deps = drawerKey()
    expect(schedule).not.toBeNull()
    expect(deps).not.toBeNull()
    expect(deps).not.toBe(schedule)
  })

  it('re_rendering_the_same_drawer_keeps_its_key_so_it_does_not_remount', () => {
    open('schedule')
    expect(drawerKey()).toBe(drawerKey())
  })
})
