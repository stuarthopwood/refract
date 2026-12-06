import { describe, expect, it, vi } from 'vitest'
import { voiceBridge } from './voice'

function setup() {
  const request = vi.fn().mockResolvedValue({ ok: true, value: null })
  const on = vi.fn().mockReturnValue(() => {})
  return { request, on, bridge: voiceBridge(request as never, on as never) }
}

describe('voiceBridge', () => {
  it('start_recording_wraps_the_session_id_in_the_object_the_contract_names', async () => {
    const { request, bridge } = setup()
    await bridge.startRecording('s1')
    expect(request).toHaveBeenCalledWith('voice.startRecording', { sessionId: 's1' })
  })

  it.each([
    ['setInputEnabled', true, 'settings.setVoiceInputEnabled', { enabled: true }],
    ['setSendOnRelease', false, 'settings.setVoiceSendOnRelease', { enabled: false }],
    ['setPushToTalkKey', 'Ctrl+Alt+KeyD', 'settings.setVoicePushToTalkKey', { chord: 'Ctrl+Alt+KeyD' }]
  ] as const)('%s_sends_the_named_settings_channel', async (method, value, channel, args) => {
    const { request, bridge } = setup()
    await (bridge[method] as (v: unknown) => Promise<unknown>)(value)
    expect(request).toHaveBeenCalledWith(channel, args)
  })

  it('subscribes_each_handler_to_its_event_channel', () => {
    const { on, bridge } = setup()
    const handler = vi.fn()
    bridge.onTranscript(handler)
    bridge.onState(handler)
    bridge.onDownloadProgress(handler)
    bridge.onOutcome(handler)
    bridge.onError(handler)
    expect(on).toHaveBeenCalledWith('voice:transcript', handler)
    expect(on).toHaveBeenCalledWith('voice:state', handler)
    expect(on).toHaveBeenCalledWith('voice:downloadProgress', handler)
    expect(on).toHaveBeenCalledWith('voice:outcome', handler)
    expect(on).toHaveBeenCalledWith('voice:error', handler)
  })
})
