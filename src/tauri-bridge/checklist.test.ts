import { describe, expect, it, vi } from 'vitest'
import { checklistBridge } from './checklist'

describe('checklistBridge', () => {
  it('item_message_sends_the_channel_and_args', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: null })
    const bridge = checklistBridge(request as never, vi.fn())

    await bridge.itemMessage('s1', 'ck1', 'i1', 7, 'value', 'blue')

    expect(request).toHaveBeenCalledWith('checklist.itemMessage', 's1', 'ck1', 'i1', 7, 'value', 'blue')
  })

  it('item_message_leaves_text_undefined_for_complete', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: null })
    const bridge = checklistBridge(request as never, vi.fn())

    await bridge.itemMessage('s1', 'ck1', 'i1', 7, 'complete')

    expect(request).toHaveBeenCalledWith('checklist.itemMessage', 's1', 'ck1', 'i1', 7, 'complete', undefined)
  })

  it('snooze_sends_the_channel_and_args', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: { snoozedUntil: 't' } })
    const bridge = checklistBridge(request as never, vi.fn())

    await bridge.snooze('s1', 'ck1', 'i1', 15)

    expect(request).toHaveBeenCalledWith('checklist.snooze', 's1', 'ck1', 'i1', 15)
  })

  it('run_now_sends_the_channel_and_args_and_returns_the_result', async () => {
    const sent = { ok: true, value: { delivery: 'queued', checklist: { id: 'ck1' } } }
    const request = vi.fn().mockResolvedValue(sent)
    const bridge = checklistBridge(request as never, vi.fn())

    const result = await bridge.runNow('s1', 'ck1', 'i1', 7)

    expect(request).toHaveBeenCalledWith('checklist.runNow', 's1', 'ck1', 'i1', 7)
    expect(result).toBe(sent)
  })

  it('set_auto_run_rides_the_mutate_channel_with_the_op_unchanged', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: null })
    const bridge = checklistBridge(request as never, vi.fn())

    await bridge.mutate('s1', 'ck1', 7, 'r1', { op: 'setAutoRun', id: 'i1', autoRun: { when: 'at', at: '2026-11-22T17:00:00Z' } })
    await bridge.mutate('s1', 'ck1', 8, null, { op: 'setAutoRun', id: 'i1', autoRun: null })

    expect(request).toHaveBeenNthCalledWith(1, 'checklist.mutate', 's1', 'ck1', 7, 'r1', {
      op: 'setAutoRun',
      id: 'i1',
      autoRun: { when: 'at', at: '2026-11-22T17:00:00Z' }
    })
    expect(request).toHaveBeenNthCalledWith(2, 'checklist.mutate', 's1', 'ck1', 8, null, { op: 'setAutoRun', id: 'i1', autoRun: null })
  })

  it('alarm_and_reveal_listen_on_their_own_events', () => {
    const on = vi.fn().mockReturnValue(() => {})
    const bridge = checklistBridge(vi.fn() as never, on)

    bridge.onAlarm(() => {})
    bridge.onReveal(() => {})

    expect(on.mock.calls.map((call) => call[0])).toEqual(['checklist:alarm', 'ui:reveal-checklist-item'])
  })
})
