import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChecklistAlarmPayload } from '../../../../shared/ipc-checklist'
import { makeChecklist, makeItem } from './checklist-fixtures'

const toastMock = vi.hoisted(() => ({ custom: vi.fn(), dismiss: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock }))
const showInChecklist = vi.hoisted(() => vi.fn())
vi.mock('@/features/chat/checklistItemActions', () => ({ showInChecklist }))

import { useChecklistStore } from '@/state/checklist-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement, type ComponentProps, type ReactElement } from 'react'
import { ChecklistAlarmToastView, alarmToastId } from './ChecklistAlarmToast'
import { initChecklistAlarmListener } from './checklist-alarm-listener'

const payload: ChecklistAlarmPayload = { sessionId: 's1', checklistId: 'p1', itemId: 'i1', kind: 'due', text: 'Write the spec', dueAt: '2026-12-04T12:00:00Z' }
const snooze = vi.fn()
let fire: (p: ChecklistAlarmPayload) => void = () => {}
let dispose: () => void = () => {}

function load(item: Parameters<typeof makeItem>[0]) {
  useChecklistStore.getState().applyUpdate({ sessionId: 's1', checklist: makeChecklist({ rev: 2, items: [makeItem(item)] }), by: 'agent' })
}

beforeEach(() => {
  vi.clearAllMocks()
  useChecklistStore.setState({ bySession: {}, revealRequest: null, snooze: snooze.mockResolvedValue(true) })
  vi.stubGlobal('window', { refract: { checklist: { onAlarm: (h: typeof fire) => ((fire = h), () => {}), onReveal: () => () => {} } } })
  dispose = initChecklistAlarmListener()
})
afterEach(() => dispose())

describe('ChecklistAlarmToastView', () => {
  it('offers_both_snoozes_and_open_with_the_step_text', () => {
    const html = renderToStaticMarkup(createElement(ChecklistAlarmToastView, { payload, onSnooze: () => {}, onOpen: () => {} }))
    for (const text of ['Snooze 5 min', 'Snooze 15 min', 'Open', 'Due now: Write the spec']) expect(html).toContain(text)
  })

  it('names_the_button_group_by_the_headline_so_the_step_is_announced_with_the_buttons', () => {
    const html = renderToStaticMarkup(createElement(ChecklistAlarmToastView, { payload, onSnooze: () => {}, onOpen: () => {} }))
    const labelledBy = /role="group"[^>]*aria-labelledby="([^"]+)"/.exec(html)?.[1]
    expect(labelledBy).toBeDefined()
    const headline = new RegExp(`<p[^>]*id="${labelledBy}"[^>]*>([^<]*)</p>`).exec(html)?.[1]
    expect(headline).toContain('Write the spec')
  })
})

describe('checklist alarm listener', () => {
  it('shows_one_toast_per_step_by_a_stable_id_that_never_times_out', () => {
    fire(payload)
    fire({ ...payload, kind: 'warning' })
    expect(toastMock.custom.mock.calls.map((c) => c[1])).toEqual([
      { id: alarmToastId('s1', 'i1'), duration: Infinity },
      { id: alarmToastId('s1', 'i1'), duration: Infinity }
    ])
  })

  it('dismisses_when_the_step_completes', () => {
    load({ id: 'i1', timeBox: { kind: 'due', at: payload.dueAt }, alarm: { on: true } })
    fire(payload)
    expect(toastMock.dismiss).not.toHaveBeenCalled()
    useChecklistStore.getState().applyUpdate({
      sessionId: 's1',
      checklist: makeChecklist({ rev: 3, items: [makeItem({ id: 'i1', status: 'complete', timeBox: { kind: 'due', at: payload.dueAt } })] }),
      by: 'agent'
    })
    expect(toastMock.dismiss).toHaveBeenCalledWith(alarmToastId('s1', 'i1'))
  })

  it('dismisses_when_the_box_is_cleared', () => {
    load({ id: 'i1', timeBox: { kind: 'due', at: payload.dueAt }, alarm: { on: true } })
    fire(payload)
    useChecklistStore.getState().applyUpdate({ sessionId: 's1', checklist: makeChecklist({ rev: 3, items: [makeItem({ id: 'i1' })] }), by: 'agent' })
    expect(toastMock.dismiss).toHaveBeenCalledWith(alarmToastId('s1', 'i1'))
  })

  it('snooze_asks_the_engine_and_closes_the_toast_but_open_reveals_the_step', async () => {
    fire(payload)
    const render: () => ReactElement<ComponentProps<typeof ChecklistAlarmToastView>> = toastMock.custom.mock.calls[0]![0]
    const { onSnooze, onOpen } = render().props
    onSnooze(15)
    await vi.waitFor(() => expect(toastMock.dismiss).toHaveBeenCalledWith(alarmToastId('s1', 'i1')))
    expect(snooze).toHaveBeenCalledWith('s1', 'i1', 15)
    onOpen()
    expect(showInChecklist).toHaveBeenCalledWith('s1', 'p1', 'i1')
  })
})