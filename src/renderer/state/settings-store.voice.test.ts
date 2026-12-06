// #2500: the voice setters keep Rust's returned row on success, toast and keep the row on failure, and
// quietly refuse on a shell without the voice bridge.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, DEFAULT_VOICE_PUSH_TO_TALK_KEY, useSettingsStore } from './settings-store'
import { notify } from './notify'

vi.mock('./notify', () => ({ notify: vi.fn() }))

function stubVoice(result: unknown) {
  const call = vi.fn(async () => result)
  vi.stubGlobal('window', { refract: { voice: { setInputEnabled: call, setPushToTalkKey: call, setSendOnRelease: call } } })
  return call
}

describe('settings-store voice setters (#2500)', () => {
  beforeEach(() => {
    // Applying a settings row mirrors it onto the root element.
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
  })
  afterEach(() => {
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
    vi.unstubAllGlobals()
    vi.mocked(notify).mockClear()
  })

  it('starts disabled with the documented chord', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ voiceInputEnabled: false, voicePushToTalkKey: 'Ctrl+Shift+Space', voiceSendOnRelease: false })
    expect(DEFAULT_VOICE_PUSH_TO_TALK_KEY).toBe('Ctrl+Shift+Space')
  })

  it('stores the row Rust returns and resolves true', async () => {
    const call = stubVoice({ ok: true, value: { ...DEFAULT_SETTINGS, voicePushToTalkKey: 'F9' } })
    await expect(useSettingsStore.getState().setVoicePushToTalkKey('F9')).resolves.toBe(true)
    expect(call).toHaveBeenCalledWith('F9')
    expect(useSettingsStore.getState().settings.voicePushToTalkKey).toBe('F9')
  })

  it('keeps the row, notifies and resolves false on a refusal', async () => {
    const error = { code: 'settings-write-failed', message: 'disk full' }
    stubVoice({ ok: false, error })
    await expect(useSettingsStore.getState().setVoiceInputEnabled(true)).resolves.toBe(false)
    expect(useSettingsStore.getState().settings).toEqual(DEFAULT_SETTINGS)
    expect(notify).toHaveBeenCalledWith(error)
  })

  it('resolves false without throwing when the shell has no voice bridge', async () => {
    vi.stubGlobal('window', { refract: {} })
    await expect(useSettingsStore.getState().setVoiceSendOnRelease(true)).resolves.toBe(false)
    expect(useSettingsStore.getState().settings).toEqual(DEFAULT_SETTINGS)
    expect(notify).not.toHaveBeenCalled()
  })
})
