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
    ['setRepliesEnabled', true, 'settings.setVoiceRepliesEnabled', { enabled: true }],
    ['download', 'tts', 'voice.download', { model: 'tts' }],
    ['cancelDownload', 'tts', 'voice.cancelDownload', { model: 'tts' }],
    ['removeModel', 'tts', 'voice.removeModel', { model: 'tts' }],
    ['setPushToTalkKey', 'Ctrl+Alt+KeyD', 'settings.setVoicePushToTalkKey', { chord: 'Ctrl+Alt+KeyD' }]
  ] as const)('%s_sends_the_named_settings_channel', async (method, value, channel, args) => {
    const { request, bridge } = setup()
    await (bridge[method] as (v: unknown) => Promise<unknown>)(value)
    expect(request).toHaveBeenCalledWith(channel, args)
  })

  it('model_requests_default_to_speech_to_text_so_version_1_callers_are_unchanged', async () => {
    const { request, bridge } = setup()
    await bridge.download()
    expect(request).toHaveBeenCalledWith('voice.download', { model: 'stt' })
  })

  it('speak_sends_the_reply_id_index_and_sentence_and_the_clip_requests_take_no_args', async () => {
    const { request, bridge } = setup()
    await bridge.speak('s1', 'r1', 2, 'Hello there.')
    await bridge.stopSpeaking()
    await bridge.pickReplyClip()
    await bridge.removeReplyClip()
    expect(request.mock.calls).toEqual([
      ['voice.speak', { sessionId: 's1', replyId: 'r1', index: 2, text: 'Hello there.' }],
      ['voice.stopSpeaking'],
      ['voice.pickReplyClip'],
      ['voice.removeReplyClip']
    ])
  })
  it('subscribes_each_handler_to_its_event_channel', () => {
    const { on, bridge } = setup()
    const handler = vi.fn()
    bridge.onTranscript(handler)
    bridge.onState(handler)
    bridge.onDownloadProgress(handler)
    bridge.onOutcome(handler)
    bridge.onError(handler)
    bridge.onSpeakState(handler)
    bridge.onSpeakError(handler)
    expect(on).toHaveBeenCalledWith('voice:transcript', handler)
    expect(on).toHaveBeenCalledWith('voice:state', handler)
    expect(on).toHaveBeenCalledWith('voice:downloadProgress', handler)
    expect(on).toHaveBeenCalledWith('voice:outcome', handler)
    expect(on).toHaveBeenCalledWith('voice:error', handler)
    expect(on).toHaveBeenCalledWith('voice:speakState', handler)
    expect(on).toHaveBeenCalledWith('voice:speakError', handler)
  })
})
