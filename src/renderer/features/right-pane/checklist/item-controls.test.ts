import { describe, expect, it, vi } from 'vitest'
import { makeItem } from './checklist-fixtures'
import { byteLength, canRefocusAfterSend, canRunNowTo, canRunWithAgent, deliveryLine, derivePresentation, dismissForm, effectiveMode, handleFormKey, isNoteStale, isSendChord, refusalLine, runWithAgentReason, sendBlock, sendLabel, shouldFocusOnOpen, showsRunWithAgent, submitAndRefocus } from './item-controls'

describe('item-controls', () => {
  it('awaiting_input_when_requires_value_and_no_value', () => {
    expect(derivePresentation(makeItem({ id: 'a', requiresValue: true }))).toBe('awaiting_input')
    expect(derivePresentation(makeItem({ id: 'a', requiresValue: true, value: 'v' }))).toBe('plain')
    expect(derivePresentation(makeItem({ id: 'a', requiresValue: true, status: 'complete' }))).toBe('plain')
  })

  it('in_progress_from_status', () => {
    expect(derivePresentation(makeItem({ id: 'a', status: 'in_progress' }))).toBe('in_progress')
    expect(derivePresentation(makeItem({ id: 'a', status: 'in_progress', requiresValue: true }))).toBe('in_progress')
  })

  it.each([
    ['a_running_agent_takes_it', true, undefined, false, false, true],
    ['a_running_agent_takes_it_even_with_a_stale_stop_reason', true, 'agent-exited', false, false, true],
    ['an_idle_stopped_session_is_woken', false, 'idle-timeout', false, false, true],
    ['a_session_not_started_yet_is_started', false, 'not-started', false, false, true],
    ['a_session_with_no_stop_reason_is_started', false, undefined, false, false, true],
    ['an_archived_session_is_refused', false, 'idle-timeout', false, true, false],
    ['a_crashed_session_is_refused', false, 'idle-timeout', true, false, false],
    ['agent_exited_is_refused', false, 'agent-exited', false, false, false],
    ['worktree_missing_is_refused', false, 'worktree-missing', false, false, false],
    ['start_failed_is_refused', false, 'start-failed', false, false, false]
  ] as const)('run_now_to_%s', (_name, agentRunning, stopReason, terminatedUnexpectedly, archived, expected) => {
    expect(canRunNowTo(agentRunning, stopReason, terminatedUnexpectedly, archived)).toBe(expected)
  })

  it('run_with_agent_needs_developer_value', () => {
    const needs = { id: 'a', requiresValue: true }
    expect(canRunWithAgent(makeItem({ ...needs }))).toBe(false)
    expect(canRunWithAgent(makeItem({ ...needs, value: 'v', valueBy: 'agent' }))).toBe(false)
    expect(canRunWithAgent(makeItem({ ...needs, value: 'v', valueBy: 'developer' }))).toBe(true)
    expect(canRunWithAgent(makeItem({ id: 'a' }))).toBe(true)
  })

  it('run_with_agent_shows_for_open_agent_and_shared_steps_only', () => {
    expect(showsRunWithAgent(makeItem({ id: 'a', owner: 'agent' }))).toBe(true)
    expect(showsRunWithAgent(makeItem({ id: 'a', owner: 'either' }))).toBe(true)
    expect(showsRunWithAgent(makeItem({ id: 'a', owner: 'human' }))).toBe(false)
    expect(showsRunWithAgent(makeItem({ id: 'a', owner: 'agent', status: 'complete' }))).toBe(false)
    expect(showsRunWithAgent(makeItem({ id: 'a', owner: 'either', status: 'complete' }))).toBe(false)
    expect(showsRunWithAgent(makeItem({ id: 'a', agentCompletable: false }))).toBe(false)
  })

  it('run_with_agent_stays_shown_but_cannot_be_sent_while_in_progress', () => {
    const working = makeItem({ id: 'a', status: 'in_progress' })
    expect(showsRunWithAgent(working)).toBe(true)
    expect(canRunWithAgent(working)).toBe(false)
  })

  it('a_waiting_step_cannot_be_run', () => {
    expect(canRunWithAgent(makeItem({ id: 'a', dependsOn: ['x'], waitingOn: ['x'] }))).toBe(false)
  })


  it('delivery_lines_for_sent_queued_held_not_running', () => {
    expect(deliveryLine('sent')).toBeNull()
    expect(deliveryLine('queued')).toBe('Queued after the current turn')
    expect(deliveryLine('held')).toBe('Held until you resume')
    expect(deliveryLine('not_running')).toBe('Agent not running')
    expect(deliveryLine('saved')).toBe('Value saved on the item')
  })

  it('byte_length_counts_utf8_bytes_not_characters', () => {
    expect(byteLength('abc')).toBe(3)
    expect(byteLength('é')).toBe(2)
    expect(byteLength('😀')).toBe(4)
  })

  it('send_block_names_the_reason', () => {
    expect(sendBlock('ask', '   ', true)).toBe('Type something to send.')
    expect(sendBlock('value', 'x'.repeat(1025), true)).toBe('Too long to send.')
    expect(sendBlock('value', 'x'.repeat(1024), true)).toBeNull()
    expect(sendBlock('ask', 'x'.repeat(1025), true)).toBeNull()
    expect(sendBlock('ask', 'x'.repeat(4097), true)).toBe('Too long to send.')
    expect(sendBlock('ask', 'hello', false)).toContain('not running')
    expect(sendBlock('value', 'hello', false)).toBeNull()
  })

  it('refusal_line_says_what_was_kept', () => {
    expect(refusalLine('value', { code: 'prompt-failed', message: '' })).toBe('Not sent. Your value is saved on the item. The agent did not take it.')
    expect(refusalLine('value', { code: 'agent-not-running', message: '' })).toBe('Not sent. Your value is still in the box. The agent is not running.')
    expect(refusalLine('ask', { code: 'odd', message: 'agent is busy.' })).toBe('Not sent. Your question is still in the box. Reason: Agent is busy.')
    expect(refusalLine('complete', { code: 'odd', message: '' })).toBe('Not sent. The item is unchanged.')
    expect(refusalLine('complete', { code: 'restore-failed', message: 'x' })).toBe('Not sent, and the item could not be restored. Check it before you try again.')
  })

  it('send_chord_needs_enter_with_ctrl_or_meta', () => {
    expect(isSendChord({ key: 'Enter', ctrlKey: true, metaKey: false })).toBe(true)
    expect(isSendChord({ key: 'Enter', ctrlKey: false, metaKey: true })).toBe(true)
    expect(isSendChord({ key: 'Enter', ctrlKey: false, metaKey: false })).toBe(false)
    expect(isSendChord({ key: 'a', ctrlKey: true, metaKey: false })).toBe(false)
  })

  it('send_label_reads_save_value_only_without_an_agent', () => {
    expect(sendLabel('value', false)).toBe('Save value')
    expect(sendLabel('value', true)).toBe('Send')
    expect(sendLabel('ask', false)).toBe('Send')
  })

  it('dismissing_closes_then_focuses_the_disclosure', () => {
    const order: string[] = []
    dismissForm(() => order.push('close'), { focus: () => order.push('focus') })
    expect(order).toEqual(['close', 'focus'])
    expect(() => dismissForm(() => {}, null)).not.toThrow()
  })

  it('focus_returns_only_after_a_send_that_went', async () => {
    const focus = vi.fn()
    await submitAndRefocus(async () => false, { focus })
    expect(focus).not.toHaveBeenCalled()
    await submitAndRefocus(async () => true, { focus })
    expect(focus).toHaveBeenCalledOnce()
  })

  it('a_shared_step_the_agent_is_running_stays_shown_but_cannot_be_sent_again_and_needs_no_reason', () => {
    for (const owner of ['agent', 'either'] as const) {
      const working = makeItem({ id: 'a', owner, status: 'in_progress' })
      expect(showsRunWithAgent(working)).toBe(true)
      expect(canRunWithAgent(working)).toBe(false)
      expect(runWithAgentReason(working, true)).toBeNull()
      expect(runWithAgentReason(working, false)).toBeNull()
    }
  })

  it('run_with_agent_reason_names_every_unfinished_dependency_without_first', () => {
    expect(runWithAgentReason(makeItem({ id: 'a', dependsOn: ['3'], waitingOn: ['3'] }), true)).toBe('Waiting on #3')
    expect(runWithAgentReason(makeItem({ id: 'a', dependsOn: ['3', '5'], waitingOn: ['3', '5'] }), true)).toBe('Waiting on #3, #5')
  })

  it('run_with_agent_reason_puts_a_wait_before_a_stopped_agent_and_stays_null_when_it_can_go', () => {
    expect(runWithAgentReason(makeItem({ id: 'a', dependsOn: ['3'], waitingOn: ['3'] }), false)).toBe('Waiting on #3')
    const plain = makeItem({ id: 'a' })
    expect(runWithAgentReason(plain, true)).toBeNull()
    expect(runWithAgentReason(plain, false)).toContain('not running')
  })

  it('run_with_agent_reason_for_a_row_with_no_value_says_to_add_one_first', () => {
    const reason = 'Needs a value first. Use Needs a value to add one.'
    expect(runWithAgentReason(makeItem({ id: 'a', requiresValue: true }), true)).toBe(reason)
    expect(runWithAgentReason(makeItem({ id: 'a', requiresValue: true, value: 'v', valueBy: 'developer' }), true)).toBeNull()
  })

  it('run_with_agent_reason_for_a_value_the_agent_set_names_the_value_set_control_not_needs_a_value', () => {
    // That row shows Value set (no Needs a value button), so the reason must not point at a control that is not there.
    const reason = 'Needs a value you set yourself first. Use Value set to replace the current one.'
    expect(runWithAgentReason(makeItem({ id: 'a', requiresValue: true, value: 'v', valueBy: 'agent' }), true)).toBe(reason)
    expect(runWithAgentReason(makeItem({ id: 'a', requiresValue: true, value: 'v' }), true)).toBe(reason)
  })

  it('run_with_agent_reason_is_null_when_the_button_is_not_shown', () => {
    expect(runWithAgentReason(makeItem({ id: 'a', owner: 'human' }), false)).toBeNull()
    expect(runWithAgentReason(makeItem({ id: 'a', status: 'complete' }), false)).toBeNull()
  })

  it('a_note_is_stale_once_the_revision_or_the_status_moves', () => {
    const stamp = { rev: 3, status: 'upcoming' as const }
    expect(isNoteStale(stamp, { rev: 3, status: 'upcoming' })).toBe(false)
    expect(isNoteStale(stamp, { rev: 4, status: 'upcoming' })).toBe(true)
    expect(isNoteStale(stamp, { rev: 3, status: 'in_progress' })).toBe(true)
  })

  it('focus_moves_only_when_the_form_goes_from_closed_to_open', () => {
    expect(shouldFocusOnOpen(false, true)).toBe(true)
    expect(shouldFocusOnOpen(true, true)).toBe(false)
    expect(shouldFocusOnOpen(true, false)).toBe(false)
    expect(shouldFocusOnOpen(false, false)).toBe(false)
  })

  it('focus_after_a_send_needs_focus_still_in_the_item_or_on_the_body', () => {
    expect(canRefocusAfterSend({ focusInsideItem: true, focusOnBody: false })).toBe(true)
    expect(canRefocusAfterSend({ focusInsideItem: false, focusOnBody: true })).toBe(true)
    expect(canRefocusAfterSend({ focusInsideItem: false, focusOnBody: false })).toBe(false)
  })

  it('focus_does_not_return_when_the_developer_moved_on', async () => {
    const focus = vi.fn()
    await submitAndRefocus(async () => true, { focus }, () => false)
    expect(focus).not.toHaveBeenCalled()
    await submitAndRefocus(async () => true, { focus }, () => true)
    expect(focus).toHaveBeenCalledOnce()
  })

  it('ask_shows_as_value_only_without_an_agent', () => {
    expect(effectiveMode('ask', false)).toBe('value')
    expect(effectiveMode('ask', true)).toBe('ask')
    expect(effectiveMode('value', false)).toBe('value')
  })

  it('escape_closes_and_is_consumed_and_ctrl_enter_sends', () => {
    const send = vi.fn()
    const close = vi.fn()
    const stopPropagation = vi.fn()
    handleFormKey({ key: 'Escape', ctrlKey: false, metaKey: false, stopPropagation }, { send, close })
    expect(close).toHaveBeenCalledOnce()
    expect(stopPropagation).toHaveBeenCalledOnce()
    handleFormKey({ key: 'Enter', ctrlKey: true, metaKey: false }, { send, close })
    expect(send).toHaveBeenCalledOnce()
  })
})
