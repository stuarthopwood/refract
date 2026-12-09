import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeChecklist, makeItem } from '../features/right-pane/checklist/checklist-fixtures'
import { draftKey, useChecklistDraftsStore } from './checklist-drafts'
import { isNoteStale } from '../features/right-pane/checklist/item-controls'
import { runItemNow, sendItemAction } from './checklist-item-send'
import { selectSessionChecklist, useChecklistStore } from './checklist-store'

const mutate = vi.fn()
const itemMessage = vi.fn()
const get = vi.fn()
const drafts = useChecklistDraftsStore
const key = draftKey({ sessionId: 's1', checklistId: 'p1', itemId: 'a' })
const send = (action: 'ask' | 'value' | 'complete', text: string | undefined, agentRunning: boolean) =>
  sendItemAction({ sessionId: 's1', itemId: 'a', action, text, agentRunning })

beforeEach(() => {
  useChecklistStore.setState({ bySession: {}, revealRequest: null })
  useChecklistStore.getState().applyUpdate({ sessionId: 's1', checklist: makeChecklist({ rev: 3, items: [makeItem({ id: 'a' })] }), by: 'developer' })
  drafts.setState({ openDrawers: {}, drafts: {}, inFlight: {}, notes: {} })
  mutate.mockReset()
  itemMessage.mockReset()
  get.mockReset()
  vi.stubGlobal('window', { refract: { checklist: { mutate, itemMessage, get } } })
  drafts.getState().openDrawer(key, 'askValue', 'trigger-a')
  drafts.getState().setText(key, 'typed')
})

describe('sendItemAction', () => {
  it('no_agent_value_saves_through_mutate_and_never_messages', async () => {
    const saved = makeChecklist({ rev: 4, items: [makeItem({ id: 'a', value: 'v', valueBy: 'developer' })] })
    mutate.mockResolvedValue({ ok: true, value: saved })

    expect(await send('value', 'v', false)).toBe(true)

    expect(mutate).toHaveBeenCalledWith('s1', 'p1', 3, null, { op: 'setValue', id: 'a', value: 'v' })
    expect(itemMessage).not.toHaveBeenCalled()
    expect(selectSessionChecklist(useChecklistStore.getState(), 's1').checklist?.rev).toBe(4)
    expect(drafts.getState().drafts[key]).toBeUndefined()
    expect(drafts.getState().notes[key]).toMatchObject({ kind: 'delivery', delivery: 'saved' })
  })

  it('a_refused_save_keeps_the_draft_and_resyncs_the_checklist', async () => {
    const current = makeChecklist({ rev: 5, items: [makeItem({ id: 'a' })] })
    mutate.mockResolvedValue({ ok: true, value: { error: { code: 'item_changed', message: 'The item changed.' }, checklist: current } })

    expect(await send('value', 'v', false)).toBe(false)

    expect(selectSessionChecklist(useChecklistStore.getState(), 's1').checklist?.rev).toBe(5)
    expect(drafts.getState().drafts[key]?.text).toBe('typed')
    expect(drafts.getState().notes[key]).toMatchObject({ kind: 'refusal', message: 'Not saved. The item changed.' })
    expect(drafts.getState().inFlight[key]).toBeUndefined()
  })

  it('a_sent_ask_clears_the_draft_and_records_the_delivery', async () => {
    itemMessage.mockResolvedValue({ ok: true, value: { delivery: 'queued', checklist: makeChecklist({ rev: 4 }) } })

    expect(await send('ask', 'why?', true)).toBe(true)

    expect(itemMessage).toHaveBeenCalledWith('s1', 'p1', 'a', 3, 'ask', 'why?')
    expect(drafts.getState().drafts[key]).toBeUndefined()
    expect(drafts.getState().notes[key]).toMatchObject({ kind: 'delivery', delivery: 'queued' })
  })

  it('a_precheck_refusal_keeps_the_draft_and_says_the_value_is_still_in_the_box', async () => {
    itemMessage.mockResolvedValue({ ok: false, error: { code: 'agent-not-running', message: 'No agent.' } })

    expect(await send('value', 'v', true)).toBe(false)

    expect(drafts.getState().drafts[key]).toEqual({ text: 'typed' })
    expect(drafts.getState().notes[key]).toMatchObject({ kind: 'refusal', message: 'Not sent. Your value is still in the box. The agent is not running.' })
  })

  it('an_engine_refusal_says_the_value_was_not_stored', async () => {
    itemMessage.mockResolvedValue({ ok: true, value: { error: { code: 'item_changed', message: 'Changed.' }, checklist: makeChecklist({ rev: 6 }) } })

    expect(await send('value', 'v', true)).toBe(false)

    expect(drafts.getState().notes[key]).toMatchObject({ kind: 'refusal', message: 'Not sent. Your value is still in the box. Reason: Changed.' })
    expect(selectSessionChecklist(useChecklistStore.getState(), 's1').checklist?.rev).toBe(6)
  })

  it('do_this_item_leaves_what_is_typed_in_place', async () => {
    itemMessage.mockResolvedValue({ ok: true, value: { delivery: 'sent', checklist: makeChecklist({ rev: 4 }) } })

    expect(await send('complete', undefined, true)).toBe(true)

    expect(itemMessage).toHaveBeenCalledWith('s1', 'p1', 'a', 3, 'complete', undefined)
    expect(drafts.getState().drafts[key]?.text).toBe('typed')
    expect(drafts.getState().openDrawers[key]?.kind).toBe('askValue')
    expect(drafts.getState().inFlight[key]).toBeUndefined()
  })

  it('a_refused_send_keeps_its_note_when_the_rust_updates_land_after_the_response', async () => {
    const settled = makeChecklist({ rev: 5, items: [makeItem({ id: 'a', rev: 5 })] })
    itemMessage.mockResolvedValue({ ok: false, error: { code: 'prompt-failed', message: 'down' } })
    get.mockResolvedValue({ ok: true, value: { checklist: settled, toolUnavailable: false } })

    expect(await send('complete', undefined, true)).toBe(false)
    useChecklistStore.getState().applyUpdate({ sessionId: 's1', checklist: settled, by: 'developer' })

    const item = selectSessionChecklist(useChecklistStore.getState(), 's1').checklist?.items[0]
    const note = drafts.getState().notes[key]
    expect(note).toMatchObject({ kind: 'refusal' })
    expect(isNoteStale(note?.stamp ?? { rev: -1, status: 'upcoming' }, { rev: item?.rev ?? -1, status: item?.status ?? 'upcoming' })).toBe(false)
  })

  it('a_failed_restore_says_so_and_resyncs_too', async () => {
    itemMessage.mockResolvedValue({ ok: false, error: { code: 'restore-failed', message: 'x' } })
    get.mockResolvedValue({ ok: true, value: { checklist: makeChecklist({ rev: 6, items: [makeItem({ id: 'a', rev: 6 })] }), toolUnavailable: false } })

    await send('complete', undefined, true)

    expect(drafts.getState().notes[key]).toMatchObject({ message: 'Not sent, and the item could not be restored. Check it before you try again.' })
    expect(selectSessionChecklist(useChecklistStore.getState(), 's1').checklist?.rev).toBe(6)
  })

  it.each([
    ['get_fails', { ok: false, error: { code: 'x', message: 'x' } }],
    ['get_has_no_checklist', { ok: true, value: { checklist: null, toolUnavailable: false } }],
  ])('a_refusal_still_records_when_the_resync_%s', async (_name, getResult) => {
    itemMessage.mockResolvedValue({ ok: false, error: { code: 'prompt-failed', message: 'down' } })
    get.mockResolvedValue(getResult)

    expect(await send('complete', undefined, true)).toBe(false)

    expect(get).toHaveBeenCalled()
    expect(drafts.getState().notes[key]).toMatchObject({ kind: 'refusal' })
    expect(drafts.getState().inFlight[key]).toBeUndefined()
    expect(selectSessionChecklist(useChecklistStore.getState(), 's1').checklist?.rev).toBe(3)
  })

  it('a_second_send_while_one_is_in_flight_is_dropped', async () => {
    drafts.getState().beginSend(key)

    expect(await send('ask', 'again', true)).toBe(false)

    expect(itemMessage).not.toHaveBeenCalled()
    expect(mutate).not.toHaveBeenCalled()
  })

  it('with_no_checklist_nothing_is_sent', async () => {
    useChecklistStore.setState({ bySession: {} })

    expect(await send('ask', 'q', true)).toBe(false)

    expect(itemMessage).not.toHaveBeenCalled()
  })

  it('a_developer_update_is_not_announced_as_the_agents', async () => {
    itemMessage.mockResolvedValue({ ok: true, value: { delivery: 'sent', checklist: makeChecklist({ rev: 4 }) } })
    await send('ask', 'q', true)

    expect(selectSessionChecklist(useChecklistStore.getState(), 's1').announcement).toBeNull()
  })

  it.each(['ask', 'complete'] as const)('a_%s_goes_to_the_steps_assignee_while_the_panels_session_keeps_the_draft', async (action) => {
    useChecklistStore.getState().applyUpdate({ sessionId: 's1', checklist: makeChecklist({ rev: 4, items: [makeItem({ id: 'a', assignee: 'm2' })] }), by: 'developer' })
    itemMessage.mockResolvedValue({ ok: true, value: { delivery: 'sent', checklist: makeChecklist({ rev: 5, items: [makeItem({ id: 'a', assignee: 'm2' })] }) } })

    expect(await send(action, action === 'ask' ? 'why?' : undefined, true)).toBe(true)

    expect(itemMessage).toHaveBeenCalledWith('m2', 'p1', 'a', 4, action, action === 'ask' ? 'why?' : undefined)
    expect(drafts.getState().notes[key]).toMatchObject({ kind: 'delivery', delivery: 'sent' })
  })

  it('an_unassigned_step_goes_to_the_open_session', async () => {
    itemMessage.mockResolvedValue({ ok: true, value: { delivery: 'sent', checklist: makeChecklist({ rev: 4 }) } })

    await send('complete', undefined, true)

    expect(itemMessage.mock.calls[0]?.[0]).toBe('s1')
  })
})

describe('runItemNow', () => {
  const runNow = vi.fn()
  beforeEach(() => {
    runNow.mockReset()
    vi.stubGlobal('window', { refract: { checklist: { mutate, itemMessage, get, runNow } } })
  })

  it('sends_one_run_now_with_the_ids_and_rev_and_never_the_item_message', async () => {
    runNow.mockResolvedValue({ ok: true, value: { delivery: 'sent', checklist: makeChecklist({ rev: 4, items: [makeItem({ id: 'a' })] }) } })

    expect(await runItemNow({ sessionId: 's1', itemId: 'a', agentRunning: true })).toBe(true)

    expect(runNow).toHaveBeenCalledOnce()
    expect(runNow).toHaveBeenCalledWith('s1', 'p1', 'a', 3)
    expect(itemMessage).not.toHaveBeenCalled()
    expect(selectSessionChecklist(useChecklistStore.getState(), 's1').checklist?.rev).toBe(4)
  })

  it('a_stale_revision_refusal_shows_the_existing_refresh_message_and_adopts_the_current_list', async () => {
    runNow.mockResolvedValue({ ok: true, value: { error: { code: 'item_changed', message: 'The item changed.' }, checklist: makeChecklist({ rev: 6, items: [makeItem({ id: 'a' })] }) } })

    expect(await runItemNow({ sessionId: 's1', itemId: 'a', agentRunning: true })).toBe(false)

    expect(selectSessionChecklist(useChecklistStore.getState(), 's1').checklist?.rev).toBe(6)
    expect(drafts.getState().notes[key]).toMatchObject({ kind: 'refusal', message: expect.stringContaining('The item changed.') })
  })
})
