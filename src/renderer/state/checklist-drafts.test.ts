import { beforeEach, describe, expect, it } from 'vitest'
import { draftKey, selectItemDraft, selectOpenDrawer, useChecklistDraftsStore } from './checklist-drafts'

const store = useChecklistDraftsStore
const a = draftKey({ sessionId: 's1', checklistId: 'p1', itemId: 'a' })
const b = draftKey({ sessionId: 's1', checklistId: 'p1', itemId: 'b' })
const stamp = { rev: 1, status: 'upcoming' as const }

beforeEach(() => {
  store.setState({ openDrawers: {}, drafts: {}, inFlight: {}, notes: {} })
})

describe('useChecklistDraftsStore', () => {
  it('draft_survives_a_refused_send', () => {
    store.getState().openDrawer(a, 'askValue', 'ta')
    store.getState().setText(a, 'my question')
    store.getState().beginSend(a)
    store.getState().refuse(a, 'Not sent.', stamp)
    expect(store.getState().drafts[a]).toEqual({ mode: 'ask', text: 'my question' })
    expect(store.getState().openDrawers[a]?.kind).toBe('askValue')
    expect(store.getState().inFlight[a]).toBeUndefined()
    expect(store.getState().notes[a]).toEqual({ kind: 'refusal', message: 'Not sent.', stamp })
  })

  it('draft_cleared_on_success', () => {
    store.getState().openDrawer(a, 'askValue', 'ta')
    store.getState().setText(a, 'v')
    store.getState().beginSend(a)
    store.getState().succeed(a, { kind: 'delivery', delivery: 'queued' }, stamp)
    expect(store.getState().drafts[a]).toBeUndefined()
    expect(store.getState().openDrawers[a]).toBeUndefined()
    expect(store.getState().inFlight[a]).toBeUndefined()
    expect(store.getState().notes[a]).toEqual({ kind: 'delivery', delivery: 'queued', stamp })
  })

  it('a_successful_send_leaves_a_schedule_drawer_on_the_same_row_open', () => {
    store.getState().openDrawer(a, 'schedule', 'ta')
    store.getState().succeed(a, null, stamp)
    expect(store.getState().openDrawers[a]).toEqual({ kind: 'schedule', triggerId: 'ta' })
  })

  it('opening_a_different_drawer_on_the_same_row_replaces_the_first', () => {
    store.getState().openDrawer(a, 'schedule', 'ts')
    store.getState().openDrawer(a, 'deps', 'td')
    expect(store.getState().openDrawers).toEqual({ [a]: { kind: 'deps', triggerId: 'td' } })
  })

  it('opening_a_drawer_on_another_row_leaves_this_rows_drawer_alone', () => {
    store.getState().openDrawer(a, 'schedule', 'ts')
    store.getState().openDrawer(b, 'deps', 'td')
    expect(store.getState().openDrawers).toEqual({ [a]: { kind: 'schedule', triggerId: 'ts' }, [b]: { kind: 'deps', triggerId: 'td' } })
  })

  it('opening_the_open_kind_again_closes_it', () => {
    store.getState().openDrawer(a, 'deps', 'td')
    store.getState().openDrawer(a, 'deps', 'td')
    expect(store.getState().openDrawers[a]).toBeUndefined()
  })

  it('the_trigger_id_of_the_latest_open_is_remembered', () => {
    store.getState().openDrawer(a, 'schedule', 'first')
    store.getState().openDrawer(a, 'deps', 'second')
    expect(selectOpenDrawer(store.getState(), a)?.triggerId).toBe('second')
  })

  it('closeDrawer_closes_only_that_row_and_keeps_its_draft', () => {
    store.getState().openDrawer(a, 'askValue', 'ta')
    store.getState().openDrawer(b, 'schedule', 'tb')
    store.getState().setText(a, 'kept')
    store.getState().closeDrawer(a)
    expect(store.getState().openDrawers).toEqual({ [b]: { kind: 'schedule', triggerId: 'tb' } })
    expect(store.getState().drafts[a]?.text).toBe('kept')
  })

  it('closeDrawer_keeps_the_state_object_when_the_row_has_none_open', () => {
    const before = store.getState().openDrawers
    store.getState().closeDrawer(a)
    expect(store.getState().openDrawers).toBe(before)
  })

  it('selectOpenDrawer_returns_the_same_object_while_only_another_row_changes', () => {
    store.getState().openDrawer(a, 'schedule', 'ts')
    const before = selectOpenDrawer(store.getState(), a)
    store.getState().openDrawer(b, 'deps', 'td')
    expect(selectOpenDrawer(store.getState(), a)).toBe(before)
    expect(selectOpenDrawer(store.getState(), 'missing')).toBeUndefined()
  })

  it('drafts_are_per_item', () => {
    store.getState().openDrawer(a, 'askValue', 'ta')
    store.getState().setText(a, 'first')
    store.getState().openDrawer(b, 'askValue', 'tb')
    store.getState().setText(b, 'second')
    expect(store.getState().drafts[a]?.text).toBe('first')
    expect(store.getState().drafts[b]?.text).toBe('second')
  })

  it('keys_differ_across_sessions_and_checklists_for_the_same_item_id', () => {
    const keys = [
      draftKey({ sessionId: 's1', checklistId: 'p1', itemId: 'i1' }),
      draftKey({ sessionId: 's2', checklistId: 'p1', itemId: 'i1' }),
      draftKey({ sessionId: 's1', checklistId: 'p2', itemId: 'i1' })
    ]
    expect(new Set(keys).size).toBe(3)
  })

  it('switching_mode_keeps_the_text', () => {
    store.getState().setText(a, 'typed')
    store.getState().setMode(a, 'value')
    expect(store.getState().drafts[a]).toEqual({ mode: 'value', text: 'typed' })
  })

  it('a_new_send_clears_the_last_note', () => {
    store.getState().refuse(a, 'no', stamp)
    store.getState().beginSend(a)
    expect(store.getState().notes[a]).toBeUndefined()
    expect(store.getState().inFlight[a]).toBe(true)
  })

  it('another_items_edit_leaves_this_items_draft_object_untouched', () => {
    store.getState().setText(a, 'one')
    const before = selectItemDraft(store.getState(), a)
    store.getState().setText(b, 'two')
    store.getState().beginSend(b)
    store.getState().succeed(b, null, stamp)
    expect(selectItemDraft(store.getState(), a)).toBe(before)
  })

  it('a_delivery_line_goes_when_the_ask_drawer_opens_but_a_refusal_stays', () => {
    store.getState().succeed(a, { kind: 'delivery', delivery: 'held' }, stamp)
    store.getState().openDrawer(a, 'askValue', 'ta')
    expect(store.getState().notes[a]).toBeUndefined()
    store.getState().refuse(a, 'no', stamp)
    store.getState().closeDrawer(a)
    store.getState().openDrawer(a, 'askValue', 'ta')
    expect(store.getState().notes[a]).toEqual({ kind: 'refusal', message: 'no', stamp })
  })

  it('settle_keeps_the_draft_and_the_open_drawer', () => {
    store.getState().openDrawer(a, 'askValue', 'ta')
    store.getState().setText(a, 'typed')
    store.getState().beginSend(a)
    store.getState().settle(a, { kind: 'delivery', delivery: 'sent' }, stamp)
    expect(store.getState().drafts[a]?.text).toBe('typed')
    expect(store.getState().openDrawers[a]?.kind).toBe('askValue')
    expect(store.getState().inFlight[a]).toBeUndefined()
    expect(store.getState().notes[a]).toEqual({ kind: 'delivery', delivery: 'sent', stamp })
  })
})

describe('useChecklistDraftsStore pruning', () => {
  const other = draftKey({ sessionId: 's2', checklistId: 'p1', itemId: 'a' })
  const next = draftKey({ sessionId: 's1', checklistId: 'p2', itemId: 'a' })
  const seed = () => {
    for (const key of [a, other, next]) {
      store.getState().openDrawer(key, 'askValue', `t-${key}`)
      store.getState().setText(key, 't')
    }
    store.getState().refuse(a, 'no', stamp)
    store.getState().beginSend(other)
    store.getState().openDrawer(a, 'schedule', 'ta')
  }

  it('pruneSessions_drops_drafts_notes_in_flight_and_the_open_form_of_unlisted_sessions', () => {
    seed()
    store.getState().pruneSessions(new Set(['s2']))
    const state = store.getState()
    expect(Object.keys(state.drafts)).toEqual([other])
    expect(Object.keys(state.notes)).toEqual([])
    expect(Object.keys(state.inFlight)).toEqual([other])
    expect(Object.keys(state.openDrawers)).toEqual([other])
  })

  it('pruneSessions_keeps_the_state_object_when_nothing_goes', () => {
    seed()
    const before = store.getState()
    store.getState().pruneSessions(new Set(['s1', 's2']))
    expect(store.getState().drafts).toBe(before.drafts)
    expect(store.getState().openDrawers).toBe(before.openDrawers)
  })

  it('pruneChecklists_drops_only_the_sessions_other_checklists', () => {
    seed()
    store.getState().pruneChecklists('s1', 'p2')
    expect(Object.keys(store.getState().drafts).sort()).toEqual([other, next].sort())
    expect(store.getState().notes[a]).toBeUndefined()
    expect(Object.keys(store.getState().openDrawers).sort()).toEqual([other, next].sort())
  })
})
