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
    ['setRecordingStyle', 'hold', 'settings.setVoiceRecordingStyle', { style: 'hold' }],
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

  it('stop_speaking_names_the_reply_only_when_one_is_given_so_a_plain_stop_stays_global', async () => {
    const { request, bridge } = setup()
    await bridge.stopSpeaking('r1')
    await bridge.stopSpeaking()
    expect(request.mock.calls).toEqual([['voice.stopSpeaking', { replyId: 'r1' }], ['voice.stopSpeaking']])
  })

  it('start_recording_and_speak_send_local_once_only_when_it_is_true_so_older_payloads_are_unchanged', async () => {
    const { request, bridge } = setup()
    await bridge.startRecording('s1', true)
    await bridge.startRecording('s1', false)
    await bridge.speak('s1', 'r1', 0, 'Hi.', true)
    await bridge.speak('s1', 'r1', 1, 'Yo.')
    expect(request.mock.calls).toEqual([
      ['voice.startRecording', { sessionId: 's1', localOnce: true }],
      ['voice.startRecording', { sessionId: 's1' }],
      ['voice.speak', { sessionId: 's1', replyId: 'r1', index: 0, text: 'Hi.', localOnce: true }],
      ['voice.speak', { sessionId: 's1', replyId: 'r1', index: 1, text: 'Yo.' }]
    ])
  })

  it('gemini_voice_commands_send_the_contract_channels_and_arguments', async () => {
    const { request, bridge } = setup()
    await bridge.geminiListVoices()
    await bridge.geminiAddCustomVoice('voice_abc', 'Mine')
    await bridge.geminiRemoveCustomVoice('voice_abc')
    await bridge.geminiCheckCustomVoices()
    await bridge.geminiAudition('Kore')
    await bridge.geminiAudition(null)
    await bridge.setVoiceLiveVoice('voice_abc')
    await bridge.setVoiceLiveFallbackVoice('Kore')
    expect(request.mock.calls).toEqual([
      ['voice.gemini.listVoices', {}],
      ['voice.gemini.addCustomVoice', { id: 'voice_abc', displayName: 'Mine' }],
      ['voice.gemini.removeCustomVoice', { id: 'voice_abc' }],
      ['voice.gemini.checkCustomVoices', {}],
      ['voice.gemini.audition', { voiceId: 'Kore' }],
      ['voice.gemini.audition', { voiceId: null }],
      ['settings.setVoiceLiveVoice', { voice: 'voice_abc' }],
      ['settings.setVoiceLiveFallbackVoice', { voice: 'Kore' }]
    ])
  })

  it('has_no_separate_replies_voice_channel_because_one_voice_serves_every_mode', () => {
    const { bridge } = setup()
    expect(bridge).not.toHaveProperty('setRepliesGeminiVoice')
  })

  it('on_gemini_error_subscribes_to_the_voice_gemini_error_event', () => {
    const { on, bridge } = setup()
    const handler = vi.fn()
    bridge.onGeminiError(handler)
    expect(on).toHaveBeenCalledWith('voice-gemini-error', handler)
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
