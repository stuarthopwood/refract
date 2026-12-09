// The repo has no jsdom, so each step is driven through the real store and helpers with a fake bridge, and the panel's rows are rendered to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

// Server rendering reads a zustand store's initial state, so the clock hook is replaced by one that reads the instant under test.
const clock = vi.hoisted(() => ({ now: 0 }))
vi.mock('@/state/checklist-clock', () => ({ useChecklistClockStore: (select: (state: { now: number }) => unknown) => select({ now: clock.now }) }))
import { CHECKLIST_CAPS, type Checklist, type ChecklistItem } from '../../../../shared/checklist'
import { checklistTriggerLabel, userTurnText } from '../../chat/userTurnText'
import { runItemNow } from '@/state/checklist-item-send'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { useChecklistDraftsStore } from '@/state/checklist-drafts'
import { resolveAutoRun, showsAutoRun, type AutoRunDraft } from './auto-run-input'
import { followAutoRunStates } from './checklist-announcements'
import { makeChecklist, makeItem } from './checklist-fixtures'
import { ChecklistRow } from './ChecklistRow'
import { ScheduleDrawer } from './ScheduleDrawer'

const DUE = Date.parse('2026-12-04T10:00:00Z')
const mutate = vi.fn()
const runNow = vi.fn()
const get = vi.fn()

const agentStep = (overrides: Partial<ChecklistItem> = {}): ChecklistItem => makeItem({ id: 'a', owner: 'agent', timeBox: { kind: 'due', at: '2026-12-04T10:00:00Z' }, ...overrides })
const listOf = (rev: number, item: ChecklistItem): Checklist => makeChecklist({ rev, items: [item] })
const read = () => selectSessionChecklist(useChecklistStore.getState(), 's1')
const heldItem = (): ChecklistItem => {
  const item = read().checklist?.items[0]
  if (item === undefined) throw new Error('no item held')
  return item
}

const renderRow = (item: ChecklistItem, now: number): string => {
  clock.now = now
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement('ol', null, createElement(ChecklistRow, { sessionId: 's1', checklistId: 'p1', agentRunning: true, isNext: false, agentName: 'Refract', item, pending: false, onTick: () => {}, refusal: undefined }))
    )
  )
}
const textOf = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

beforeEach(() => {
  useChecklistStore.setState({ bySession: {}, revealRequest: null })
  useChecklistDraftsStore.setState({ openDrawers: {}, drafts: {}, inFlight: {}, notes: {} })
  mutate.mockReset()
  runNow.mockReset()
  get.mockReset()
  vi.stubGlobal('window', { refract: { checklist: { mutate, runNow, get } } })
  useChecklistStore.getState().applyUpdate({ sessionId: 's1', checklist: listOf(3, agentStep()), by: 'developer' })
})

describe('scheduled run, end to end with a fake bridge', () => {
  it('arming_through_the_control_sends_one_setAutoRun_and_a_ran_update_shows_the_chip_and_the_announcement', async () => {
    const draft: AutoRunDraft = { on: true, when: 'due', date: '', time: '' }
    const resolved = resolveAutoRun(draft, DUE - 3_600_000)
    expect(resolved).toEqual({ ok: true, autoRun: { when: 'due' } })
    if (!resolved.ok) return
    mutate.mockResolvedValue({ ok: true, value: listOf(4, agentStep({ rev: 2, autoRun: { when: 'due' }, autoRunState: 'armed' })) })

    await useChecklistStore.getState().setAutoRun('s1', 'a', resolved.autoRun)

    expect(mutate).toHaveBeenCalledExactlyOnceWith('s1', 'p1', 3, null, { op: 'setAutoRun', id: 'a', autoRun: { when: 'due' } })
    expect(textOf(renderRow(heldItem(), DUE - 60_000))).toContain('Runs at')
    const armedStates = followAutoRunStates(null, read().checklist?.items ?? [], DUE - 60_000, () => '10:00')
    expect(armedStates.message).toBeNull()

    // Rust stamps the run without bumping rev, and the update still lands.
    useChecklistStore.getState().applyUpdate({ sessionId: 's1', checklist: listOf(4, agentStep({ rev: 2, autoRun: { when: 'due' }, autoRunState: 'ran' })), by: 'agent' })
    const html = renderRow(heldItem(), DUE + 5_000)
    expect(html).toContain('data-run-state="ran"')
    expect(textOf(html)).toContain('Ran ')
    expect(followAutoRunStates(armedStates.states, read().checklist?.items ?? [], DUE + 5_000, () => '10:00').message).toBe('Item a: ran automatically at 10:00')
    expect(runNow).not.toHaveBeenCalled()
  })

  it('a_missed_step_shows_the_chip_and_run_now_sends_one_runNow_with_the_held_rev', async () => {
    useChecklistStore.getState().applyUpdate({ sessionId: 's1', checklist: listOf(4, agentStep({ rev: 2, autoRun: { when: 'due' }, autoRunState: 'missed' })), by: 'agent' })
    runNow.mockResolvedValue({ ok: true, value: { delivery: 'sent', checklist: listOf(5, agentStep({ rev: 3, status: 'in_progress', autoRun: { when: 'due' }, autoRunState: 'ran' })) } })

    const html = renderRow(heldItem(), DUE + CHECKLIST_CAPS.autoRunLateMs + 1_000)
    expect(html).toContain('data-run-state="missed"')
    expect(textOf(html)).toContain('Missed')

    expect(await runItemNow({ sessionId: 's1', itemId: 'a', agentRunning: true })).toBe(true)

    expect(runNow).toHaveBeenCalledExactlyOnceWith('s1', 'p1', 'a', 4)
    expect(read().checklist?.rev).toBe(5)
    expect(mutate).not.toHaveBeenCalled()
  })

  it('the_chat_card_for_a_scripted_scheduled_turn_leads_with_its_trigger', () => {
    const turn = (trigger?: 'scheduled' | 'runNow') => ({ text: 'Complete item a', source: { kind: 'checklist-item' as const, checklistId: 'p1', itemId: 'a', action: 'complete' as const, ...(trigger === undefined ? {} : { trigger }) } })
    expect(userTurnText(turn('scheduled'))).toBe('Scheduled: asked the agent to complete this step')
    expect(userTurnText(turn('runNow'))).toBe('Run now: asked the agent to complete this step')
    expect(userTurnText(turn())).toBe('Asked the agent to complete this step')
    expect(checklistTriggerLabel(turn('scheduled').source)).toBe('Scheduled')
  })

  it('no_control_is_offered_for_a_human_owned_step_and_one_is_for_an_agent_step', () => {
    const humanStep = agentStep({ owner: 'human' })
    expect(showsAutoRun(humanStep)).toBe(false)
    expect(showsAutoRun(agentStep({ agentCompletable: false }))).toBe(false)
    expect(showsAutoRun(agentStep({ timeBox: undefined }))).toBe(false)
    const render = (item: ChecklistItem): string => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ScheduleDrawer, { sessionId: 's1', checklistId: 'p1', item })))
    expect(textOf(render(humanStep))).not.toContain('Run automatically')
    expect(textOf(render(agentStep()))).toContain('Run automatically')
  })

  it('a_version_4_payload_with_no_run_fields_mounts_with_no_chip_and_no_scheduled_state', () => {
    const v4 = listOf(6, agentStep())
    expect('autoRun' in (v4.items[0] ?? {})).toBe(false)
    expect(useChecklistStore.getState().applyUpdate({ sessionId: 's1', checklist: v4, by: 'agent' })).toBe(true)
    const html = renderRow(heldItem(), DUE - 60_000)
    expect(html).not.toContain('checklist-run-chip')
    expect(followAutoRunStates(null, read().checklist?.items ?? [], DUE + 1_000_000).message).toBeNull()
  })
})
