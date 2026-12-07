import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeChecklist, makeItem } from '../features/right-pane/checklist/checklist-fixtures'
import { refusalMessage } from '../features/right-pane/checklist/checklist-refusal'
import { selectSessionChecklist, useChecklistStore } from './checklist-store'

const mutate = vi.fn()
const snooze = vi.fn()
const read = (sessionId: string) => selectSessionChecklist(useChecklistStore.getState(), sessionId)

beforeEach(() => {
  useChecklistStore.setState({ bySession: {}, revealRequest: null })
  mutate.mockReset()
  snooze.mockReset()
  vi.stubGlobal('window', { refract: { checklist: { get: vi.fn(), mutate, snooze } } })
  useChecklistStore.getState().applyUpdate({
    sessionId: 's1',
    checklist: makeChecklist({ rev: 4, items: [makeItem({ id: 'i1' }), makeItem({ id: 'i2' })] }),
    by: 'agent'
  })
})

describe('useChecklistStore.setTimeBox', () => {
  it('sends_one_edit_with_the_box_and_the_bell_at_the_rendered_rev', async () => {
    mutate.mockResolvedValue({ ok: true, value: makeChecklist({ rev: 5 }) })
    await useChecklistStore.getState().setTimeBox('s1', 'i2', { timeBox: { kind: 'duration', minutes: 25 }, alarm: { on: true, warnMinutes: 5 } })
    expect(mutate).toHaveBeenCalledWith('s1', 'p1', 4, null, {
      op: 'edit',
      id: 'i2',
      timeBox: { kind: 'duration', minutes: 25 },
      alarm: { on: true, warnMinutes: 5 }
    })
    expect(read('s1').checklist?.rev).toBe(5)
    expect(read('s1').pending).toEqual({})
  })

  it('clearing_the_box_sends_kind_none_and_leaves_the_bell_out', async () => {
    mutate.mockResolvedValue({ ok: true, value: makeChecklist({ rev: 5 }) })
    await useChecklistStore.getState().setTimeBox('s1', 'i1', { timeBox: { kind: 'none' } })
    expect(mutate.mock.calls[0]?.[4]).toEqual({ op: 'edit', id: 'i1', timeBox: { kind: 'none' } })
  })

  it.each(['invalid_time_box', 'invalid_alarm'])('a_refused_%s_stays_on_the_row_and_leaves_the_checklist_as_it_was', async (code) => {
    mutate.mockResolvedValue({ ok: true, value: { error: { code, message: 'raw' }, checklist: null } })
    await useChecklistStore.getState().setTimeBox('s1', 'i1', { timeBox: { kind: 'duration', minutes: 0 } })
    const refusal = read('s1').refusals.i1
    expect(refusal).toMatchObject({ code, op: 'time' })
    expect(read('s1').checklist?.rev).toBe(4)
    expect(read('s1').pending).toEqual({})
  })

  it('the_two_refusals_read_as_sentences_that_say_what_to_fix_not_the_raw_message', () => {
    expect(refusalMessage({ code: 'invalid_time_box', message: 'raw', op: 'time' })).toContain('time box was not accepted')
    expect(refusalMessage({ code: 'invalid_alarm', message: 'raw', op: 'time' })).toContain('Warn me needs a whole number of minutes')
  })

  it('a_later_valid_save_clears_the_earlier_refusal', async () => {
    mutate.mockResolvedValueOnce({ ok: true, value: { error: { code: 'invalid_time_box', message: 'raw' }, checklist: null } })
    await useChecklistStore.getState().setTimeBox('s1', 'i1', { timeBox: { kind: 'duration', minutes: 0 } })
    mutate.mockResolvedValue({ ok: true, value: makeChecklist({ rev: 5 }) })
    await useChecklistStore.getState().setTimeBox('s1', 'i1', { timeBox: { kind: 'duration', minutes: 5 } })
    expect(read('s1').refusals).toEqual({})
  })

  it('an_unknown_item_sends_nothing', async () => {
    await useChecklistStore.getState().setTimeBox('s1', 'i9', { timeBox: { kind: 'none' } })
    expect(mutate).not.toHaveBeenCalled()
  })
})

describe('useChecklistStore.setAlarm', () => {
  it('sends_an_edit_that_carries_only_the_bell_at_the_rendered_rev', async () => {
    mutate.mockResolvedValue({ ok: true, value: makeChecklist({ rev: 5 }) })
    await useChecklistStore.getState().setAlarm('s1', 'i2', { on: false, warnMinutes: 7 })
    expect(mutate).toHaveBeenCalledWith('s1', 'p1', 4, null, { op: 'edit', id: 'i2', alarm: { on: false, warnMinutes: 7 } })
    expect(read('s1').checklist?.rev).toBe(5)
    expect(read('s1').pending).toEqual({})
  })

  it('a_press_while_the_save_is_in_flight_sends_nothing_more', async () => {
    let finish: (value: unknown) => void = () => {}
    mutate.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const first = useChecklistStore.getState().setAlarm('s1', 'i1', { on: true, warnMinutes: 5 })
    await useChecklistStore.getState().setAlarm('s1', 'i1', { on: false, warnMinutes: 5 })
    expect(mutate).toHaveBeenCalledTimes(1)
    finish({ ok: true, value: makeChecklist({ rev: 5 }) })
    await first
  })

  it('a_refused_bell_shows_on_the_row_and_leaves_the_checklist_as_it_was', async () => {
    mutate.mockResolvedValue({ ok: true, value: { error: { code: 'invalid_alarm', message: 'raw' }, checklist: null } })
    await useChecklistStore.getState().setAlarm('s1', 'i1', { on: true, warnMinutes: 5 })
    expect(read('s1').refusals.i1).toMatchObject({ code: 'invalid_alarm', op: 'time' })
    expect(read('s1').checklist?.rev).toBe(4)
  })
})

describe('useChecklistStore.snooze', () => {
  it('asks_for_the_snooze_on_the_held_checklist_and_leaves_rev_and_refusals_alone', async () => {
    snooze.mockResolvedValue({ ok: true, value: undefined })
    await expect(useChecklistStore.getState().snooze('s1', 'i1', 15)).resolves.toBe(true)
    expect(snooze).toHaveBeenCalledWith('s1', 'p1', 'i1', 15)
    expect(read('s1').checklist?.rev).toBe(4)
    expect(read('s1').refusals).toEqual({})
  })

  it('a_refused_snooze_shows_on_the_row_and_resolves_false', async () => {
    snooze.mockResolvedValue({ ok: false, error: { code: 'unknown_item', message: 'That step is gone.' } })
    await expect(useChecklistStore.getState().snooze('s1', 'i1', 5)).resolves.toBe(false)
    expect(read('s1').refusals.i1).toEqual({ code: 'unknown_item', message: 'That step is gone.', op: 'time' })
  })

  it('without_a_checklist_nothing_is_sent', async () => {
    await expect(useChecklistStore.getState().snooze('s2', 'i1', 5)).resolves.toBe(false)
    expect(snooze).not.toHaveBeenCalled()
  })

  it('a_late_result_for_a_pruned_session_does_not_bring_it_back', async () => {
    snooze.mockImplementation(async () => {
      useChecklistStore.getState().pruneSessions(new Set())
      return { ok: false, error: { code: 'x', message: 'late' } }
    })
    await expect(useChecklistStore.getState().snooze('s1', 'i1', 5)).resolves.toBe(false)
    expect(useChecklistStore.getState().bySession.s1).toBeUndefined()
  })
})
