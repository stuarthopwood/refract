// No jsdom: the real stores run in node against a stubbed `window.refract.voice` bridge.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcError, IpcErrorCode } from '../../shared/ipc'
import type { GeminiModelList, Settings, VoiceMode, VoiceProvider } from '../../shared/model'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'
import { effectiveProvider, useVoiceGeminiStore, voiceReadiness, type VoiceReadiness } from './voice-gemini-store'

const bridge = {
  geminiKeyStatus: vi.fn(),
  geminiSetKey: vi.fn(),
  geminiClearKey: vi.fn(),
  geminiListModels: vi.fn(),
  geminiResolveProvider: vi.fn(),
  setProvider: vi.fn(),
  setModel: vi.fn(),
  setThinkingLevel: vi.fn(),
  setPersona: vi.fn(),
  setVoiceLiveVoice: vi.fn(),
  geminiListVoices: vi.fn(),
  geminiAddCustomVoice: vi.fn(),
  geminiRemoveCustomVoice: vi.fn(),
  geminiCheckCustomVoices: vi.fn(),
  geminiAudition: vi.fn(),
  setVoiceLiveFallbackVoice: vi.fn(),
  stopSpeaking: vi.fn()
}

const ok = <T>(value: T) => ({ ok: true as const, value })
const fail = (code: IpcErrorCode, message = `${code} message`) => ({ ok: false as const, error: { code, message } satisfies IpcError })
const store = () => useVoiceGeminiStore.getState()
const list = (mode: VoiceMode, ids: string[], defaultModelId: string | null = ids[0] ?? null): GeminiModelList => ({
  mode,
  models: ids.map((id) => ({ id, displayName: id })),
  defaultModelId
})

beforeEach(() => {
  vi.clearAllMocks()
  for (const fn of Object.values(bridge)) fn.mockReset()
  vi.stubGlobal('window', { refract: { voice: bridge } })
  // The settings store mirrors some settings onto the root element on every change.
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  useVoiceGeminiStore.setState(useVoiceGeminiStore.getInitialState(), true)
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
})
afterEach(() => vi.unstubAllGlobals())

describe('Gemini key state (#2931, FR-001, US1/AC1-3)', () => {
  it.each([true, false])('reflects_a_key_status_of_set_%s', async (set) => {
    bridge.geminiKeyStatus.mockResolvedValue(ok({ set }))
    await store().refreshKeyStatus()
    expect(store().keySet).toBe(set)
  })

  it('starts_unknown_so_the_row_can_say_it_is_checking', () => {
    expect(store().keySet).toBeNull()
  })

  it('keeps_the_last_known_status_and_records_a_status_error_apart_from_the_save_error_when_the_status_read_fails', async () => {
    bridge.geminiKeyStatus.mockResolvedValueOnce(ok({ set: true }))
    await store().refreshKeyStatus()
    bridge.geminiKeyStatus.mockResolvedValueOnce(fail('keystore_unavailable'))
    await store().refreshKeyStatus()
    expect(store().keySet).toBe(true)
    expect(store().keyStatusError?.code).toBe('keystore_unavailable')
    expect(store().keyError).toBeNull()
  })

  it('a_later_good_status_read_clears_the_status_error', async () => {
    bridge.geminiKeyStatus.mockResolvedValueOnce(fail('keystore_unavailable'))
    await store().refreshKeyStatus()
    bridge.geminiKeyStatus.mockResolvedValueOnce(ok({ set: false }))
    await store().refreshKeyStatus()
    expect(store().keyStatusError).toBeNull()
  })

  it('sends_the_typed_key_once_and_never_holds_it_afterwards', async () => {
    bridge.geminiSetKey.mockResolvedValue(ok({ set: true }))
    expect(await store().saveKey('AIza-very-secret')).toBe(true)
    expect(bridge.geminiSetKey).toHaveBeenCalledExactlyOnceWith('AIza-very-secret')
    expect(store().keySet).toBe(true)
    expect(JSON.stringify(store())).not.toContain('AIza-very-secret')
  })

  it('replacing_a_key_sends_the_new_one_and_clears_stale_mode_errors', async () => {
    useVoiceGeminiStore.setState({ keySet: true, errors: { live: { code: 'gemini_invalid_key', message: 'rejected' } } })
    bridge.geminiSetKey.mockResolvedValue(ok({ set: true }))
    await store().saveKey('AIza-new')
    expect(bridge.geminiSetKey).toHaveBeenCalledExactlyOnceWith('AIza-new')
    expect(store().keySet).toBe(true)
    expect(store().errors).toEqual({})
  })

  it('a_rejected_save_leaves_the_key_unset_and_records_the_typed_error_without_the_key', async () => {
    bridge.geminiSetKey.mockResolvedValue(fail('gemini_invalid_key'))
    expect(await store().saveKey('AIza-bad')).toBe(false)
    expect(store().keySet).toBeNull()
    expect(store().keyError?.code).toBe('gemini_invalid_key')
    expect(store().keyStatusError).toBeNull()
    expect(JSON.stringify(store())).not.toContain('AIza-bad')
  })

  it('a_later_successful_save_clears_the_key_error', async () => {
    bridge.geminiSetKey.mockResolvedValueOnce(fail('gemini_offline'))
    await store().saveKey('AIza-x')
    bridge.geminiSetKey.mockResolvedValueOnce(ok({ set: true }))
    await store().saveKey('AIza-x')
    expect(store().keyError).toBeNull()
  })

  it('clearing_the_key_flips_to_not_set_and_drops_the_model_lists_and_errors', async () => {
    useVoiceGeminiStore.setState({ keySet: true, models: { live: list('live', ['gemini-4-live']) }, errors: { live: { code: 'gemini_offline', message: 'x' } } })
    bridge.geminiClearKey.mockResolvedValue(ok({ set: false }))
    expect(await store().clearKey()).toBe(true)
    expect(store()).toMatchObject({ keySet: false, models: {}, errors: {} })
  })

  it('a_failed_clear_keeps_the_key_set_and_records_the_error', async () => {
    useVoiceGeminiStore.setState({ keySet: true })
    bridge.geminiClearKey.mockResolvedValue(fail('keystore_unavailable'))
    expect(await store().clearKey()).toBe(false)
    expect(store().keySet).toBe(true)
    expect(store().keyError?.code).toBe('keystore_unavailable')
    expect(store().keyStatusError).toBeNull()
  })

  it.each([
    ['saving', () => bridge.geminiSetKey.mockResolvedValue(ok({ set: true })), () => store().saveKey('AIza-new')],
    ['clearing', () => bridge.geminiClearKey.mockResolvedValue(ok({ set: false })), () => store().clearKey()]
  ])('%s_the_key_clears_a_refused_provider_switch_but_keeps_thinking_and_persona_errors', async (_name, arrange, act) => {
    const error: IpcError = { code: 'gemini_missing_key', message: 'Add a Gemini API key first' }
    useVoiceGeminiStore.setState({ settingsErrors: { live: error, replies: error, thinking: error, persona: error } })
    arrange()
    await act()
    expect(store().settingsErrors).toEqual({ thinking: error, persona: error })
  })

  it('a_status_read_that_returns_after_a_save_or_clear_cannot_overwrite_the_key_state', async () => {
    let resolve!: (value: unknown) => void
    bridge.geminiKeyStatus.mockReturnValueOnce(new Promise((done) => (resolve = done)))
    const pending = store().refreshKeyStatus()
    bridge.geminiSetKey.mockResolvedValue(ok({ set: true }))
    await store().saveKey('AIza-new')
    resolve(ok({ set: false }))
    await pending
    expect(store().keySet).toBe(true)
  })
})

describe('Gemini model lists (#2931, FR-007, FR-008, US3)', () => {
  it('stores_each_modes_list_and_a_model_Google_adds_later_appears_with_no_code_change', async () => {
    bridge.geminiListModels.mockResolvedValueOnce(ok(list('live', ['gemini-3-live'])))
    await store().loadModels('live')
    bridge.geminiListModels.mockResolvedValueOnce(ok(list('live', ['gemini-5-live', 'gemini-3-live'])))
    await store().loadModels('live')
    expect(store().models.live?.models.map((model) => model.id)).toEqual(['gemini-5-live', 'gemini-3-live'])
    expect(bridge.geminiListModels).toHaveBeenLastCalledWith('live')
  })

  it('a_failed_refresh_keeps_the_last_good_list_and_records_the_error_for_that_mode_only', async () => {
    bridge.geminiListModels.mockResolvedValueOnce(ok(list('live', ['gemini-4-live'])))
    bridge.geminiListModels.mockResolvedValueOnce(ok(list('dictation', ['gemini-4-flash'])))
    await store().loadModels('live')
    await store().loadModels('dictation')
    bridge.geminiListModels.mockResolvedValueOnce(fail('gemini_offline'))
    await store().loadModels('live')
    expect(store().models.live?.models.map((model) => model.id)).toEqual(['gemini-4-live'])
    expect(store().errors.live?.code).toBe('gemini_offline')
    expect(store().errors.dictation).toBeUndefined()
    expect(store().models.dictation?.models).toHaveLength(1)
  })

  it('the_next_good_refresh_clears_the_error', async () => {
    bridge.geminiListModels.mockResolvedValueOnce(fail('gemini_rate_limited'))
    await store().loadModels('replies')
    bridge.geminiListModels.mockResolvedValueOnce(ok(list('replies', ['gemini-4-tts'])))
    await store().loadModels('replies')
    expect(store().errors.replies).toBeUndefined()
  })

  it.each([
    ['clearing the key', () => bridge.geminiClearKey.mockResolvedValue(ok({ set: false })), () => store().clearKey()],
    ['replacing the key', () => bridge.geminiSetKey.mockResolvedValue(ok({ set: true })), () => store().saveKey('AIza-new')]
  ])('drops_a_list_or_error_requested_before_%s_so_it_never_shows_for_the_new_key', async (_name, arrange, act) => {
    for (const answer of [ok(list('live', ['gemini-old-live'])), fail('gemini_invalid_key')]) {
      useVoiceGeminiStore.setState(useVoiceGeminiStore.getInitialState(), true)
      useVoiceGeminiStore.setState({ keySet: true })
      arrange()
      let resolve!: (value: unknown) => void
      const listing = new Promise((done) => (resolve = done))
      bridge.geminiListModels.mockReturnValueOnce(listing)
      const pending = store().loadModels('live')
      await act()
      resolve(answer)
      await pending
      expect(store().models).toEqual({})
      expect(store().errors).toEqual({})
    }
  })

  it('a_replaced_key_bumps_the_epoch_while_staying_set_so_a_view_can_reload_the_lists_but_a_failed_save_does_not', async () => {
    useVoiceGeminiStore.setState({ keySet: true })
    const before = store().keyEpoch
    bridge.geminiSetKey.mockResolvedValueOnce(fail('gemini_invalid_key'))
    await store().saveKey('AIza-bad')
    expect(store().keyEpoch).toBe(before)
    bridge.geminiSetKey.mockResolvedValueOnce(ok({ set: true }))
    await store().saveKey('AIza-new')
    expect(store().keySet).toBe(true)
    expect(store().keyEpoch).toBe(before + 1)
  })
})

describe('Use local this time (#2931, FR-013, US6/AC3)', () => {
  const geminiSettings: Settings = { ...DEFAULT_SETTINGS, voiceLiveProvider: 'gemini', voiceDictationProvider: 'gemini' }

  beforeEach(() => useSettingsStore.setState({ settings: geminiSettings }))

  it('sets_the_one_shot_flag_for_that_mode_clears_its_error_and_leaves_the_saved_provider_alone', () => {
    useVoiceGeminiStore.setState({ errors: { live: { code: 'gemini_offline', message: 'x' }, dictation: { code: 'gemini_offline', message: 'x' } } })
    store().useLocalThisTime('live')
    expect(store().localOnce).toEqual({ live: true })
    expect(store().errors.live).toBeUndefined()
    expect(store().errors.dictation).toBeDefined()
    expect(useSettingsStore.getState().settings.voiceLiveProvider).toBe('gemini')
    expect(bridge.setProvider).not.toHaveBeenCalled()
  })

  it('consumeLocalOnce_is_true_once_then_false_and_only_for_its_own_mode', () => {
    store().useLocalThisTime('live')
    expect(store().consumeLocalOnce('dictation')).toBe(false)
    expect(store().consumeLocalOnce('live')).toBe(true)
    expect(store().consumeLocalOnce('live')).toBe(false)
    expect(store().localOnce).toEqual({})
  })

  it('the_next_resolve_runs_local_once_then_asks_normally_and_the_saved_provider_never_changes', async () => {
    bridge.geminiResolveProvider.mockResolvedValueOnce(ok({ provider: 'local' as VoiceProvider }))
    bridge.geminiResolveProvider.mockResolvedValueOnce(ok({ provider: 'gemini' as VoiceProvider }))
    store().useLocalThisTime('live')
    expect(await store().resolveProvider('live')).toBe('local')
    expect(await store().resolveProvider('live')).toBe('gemini')
    expect(bridge.geminiResolveProvider.mock.calls).toEqual([
      ['live', true],
      ['live', false]
    ])
    expect(useSettingsStore.getState().settings.voiceLiveProvider).toBe('gemini')
  })

  it('a_resolve_for_another_mode_does_not_spend_the_flag', async () => {
    bridge.geminiResolveProvider.mockResolvedValue(ok({ provider: 'gemini' as VoiceProvider }))
    store().useLocalThisTime('live')
    await store().resolveProvider('dictation')
    expect(bridge.geminiResolveProvider).toHaveBeenCalledExactlyOnceWith('dictation', false)
    expect(store().localOnce.live).toBe(true)
  })

  it('a_failed_resolve_returns_null_and_shows_the_typed_error_for_that_mode_until_a_good_resolve', async () => {
    bridge.geminiResolveProvider.mockResolvedValueOnce(fail('gemini_missing_key'))
    expect(await store().resolveProvider('live')).toBeNull()
    expect(store().errors.live?.code).toBe('gemini_missing_key')
    bridge.geminiResolveProvider.mockResolvedValueOnce(ok({ provider: 'local' as VoiceProvider }))
    expect(await store().resolveProvider('live')).toBe('local')
    expect(store().errors.live).toBeUndefined()
  })
})

describe('Saving Gemini settings (#2931, FR-004, FR-010, FR-011)', () => {
  it('setProvider_commits_the_returned_settings_and_clears_the_modes_error', async () => {
    useVoiceGeminiStore.setState({ errors: { dictation: { code: 'gemini_offline', message: 'x' } } })
    bridge.setProvider.mockResolvedValue(ok({ ...DEFAULT_SETTINGS, voiceDictationProvider: 'gemini' }))
    expect(await store().setProvider('dictation', 'gemini')).toBe(true)
    expect(bridge.setProvider).toHaveBeenCalledExactlyOnceWith('dictation', 'gemini')
    expect(useSettingsStore.getState().settings.voiceDictationProvider).toBe('gemini')
    expect(store().errors.dictation).toBeUndefined()
  })

  describe('switching a mode to Gemini in place', () => {
    beforeEach(() => {
      useVoiceGeminiStore.setState({ keySet: true })
      bridge.setProvider.mockResolvedValue(ok({ ...DEFAULT_SETTINGS, voiceDictationProvider: 'gemini' }))
    })

    it('loads_the_modes_list_so_a_failing_listing_shows_its_inline_error_instead_of_a_bare_Default', async () => {
      bridge.geminiListModels.mockResolvedValue(fail('gemini_invalid_key'))
      await store().setProvider('dictation', 'gemini')
      expect(bridge.geminiListModels).toHaveBeenCalledExactlyOnceWith('dictation')
      expect(store().errors.dictation?.code).toBe('gemini_invalid_key')
    })

    it('loads_the_modes_list_when_it_succeeds', async () => {
      bridge.geminiListModels.mockResolvedValue(ok(list('dictation', ['gemini-4-flash'])))
      await store().setProvider('dictation', 'gemini')
      expect(store().models.dictation?.models).toHaveLength(1)
    })

    it('does_not_fetch_again_when_a_good_list_is_already_held', async () => {
      useVoiceGeminiStore.setState({ models: { dictation: list('dictation', ['gemini-4-flash']) } })
      await store().setProvider('dictation', 'gemini')
      expect(bridge.geminiListModels).not.toHaveBeenCalled()
    })

    it('reloads_a_held_list_when_the_mode_has_a_hidden_error_so_the_stale_error_is_replaced', async () => {
      useVoiceGeminiStore.setState({
        models: { dictation: list('dictation', ['gemini-4-flash']) },
        errors: { dictation: { code: 'gemini_offline', message: 'x' } }
      })
      bridge.geminiListModels.mockResolvedValue(ok(list('dictation', ['gemini-5-flash'])))
      await store().setProvider('dictation', 'gemini')
      expect(bridge.geminiListModels).toHaveBeenCalledExactlyOnceWith('dictation')
      expect(store().errors.dictation).toBeUndefined()
      expect(store().models.dictation?.models.map((model) => model.id)).toEqual(['gemini-5-flash'])
    })

    it('does_not_fetch_for_a_switch_to_Local_or_when_no_key_is_set', async () => {
      bridge.setProvider.mockResolvedValue(ok({ ...DEFAULT_SETTINGS, voiceDictationProvider: 'local' }))
      await store().setProvider('dictation', 'local')
      useVoiceGeminiStore.setState({ keySet: false })
      bridge.setProvider.mockResolvedValue(ok({ ...DEFAULT_SETTINGS, voiceDictationProvider: 'gemini' }))
      await store().setProvider('dictation', 'gemini')
      expect(bridge.geminiListModels).not.toHaveBeenCalled()
    })
  })

  it('a_refused_gemini_choice_records_the_typed_error_in_the_modes_settings_error_and_keeps_the_settings', async () => {
    bridge.setProvider.mockResolvedValue(fail('gemini_missing_key'))
    expect(await store().setProvider('dictation', 'gemini')).toBe(false)
    expect(store().settingsErrors.dictation?.code).toBe('gemini_missing_key')
    expect(store().errors.dictation).toBeUndefined()
    expect(useSettingsStore.getState().settings).toBe(DEFAULT_SETTINGS)
  })

  it('any_other_save_failure_is_recorded_for_its_row_and_not_as_a_mode_error', async () => {
    const error = { code: 'invalid-argument', message: 'bad' }
    bridge.setProvider.mockResolvedValue({ ok: false, error })
    expect(await store().setProvider('live', 'local')).toBe(false)
    expect(store().settingsErrors).toEqual({ live: error })
    expect(store().errors).toEqual({})
    bridge.setProvider.mockResolvedValue(ok(DEFAULT_SETTINGS))
    await store().setProvider('live', 'local')
    expect(store().settingsErrors).toEqual({})
  })

  it.each([
    ['setModel', () => store().setModel('replies', 'gemini-4-tts'), bridge.setModel, ['replies', 'gemini-4-tts'], { voiceRepliesModel: 'gemini-4-tts' }],
    ['setThinkingLevel', () => store().setThinkingLevel('high'), bridge.setThinkingLevel, ['high'], { voiceLiveThinkingLevel: 'high' }],
    ['setLiveVoice', () => store().setLiveVoice('Puck'), bridge.setVoiceLiveVoice, ['Puck'], { voiceLiveVoice: 'Puck' }],
    ['setPersona', () => store().setPersona('Warm and brief.'), bridge.setPersona, ['Warm and brief.'], { voicePersona: 'Warm and brief.' }]
  ] as const)('%s_passes_exactly_its_arguments_to_the_bridge_and_commits_the_result', async (_name, act, fn, args, patch) => {
    fn.mockResolvedValue(ok({ ...DEFAULT_SETTINGS, ...patch }))
    expect(await act()).toBe(true)
    expect(fn).toHaveBeenCalledExactlyOnceWith(...args)
    expect(useSettingsStore.getState().settings).toMatchObject(patch)
  })

  it('a_failed_persona_save_returns_false_so_the_field_shows_its_save_error', async () => {
    bridge.setPersona.mockResolvedValue(fail('invalid-argument'))
    expect(await store().setPersona('x')).toBe(false)
    expect(useSettingsStore.getState().settings).toBe(DEFAULT_SETTINGS)
  })

  it('a_refused_live_voice_is_recorded_under_the_live_voice_row_and_a_later_save_clears_it', async () => {
    bridge.setVoiceLiveVoice.mockResolvedValue(fail('invalid-argument', 'Voice rejected'))
    expect(await store().setLiveVoice('voice_custom')).toBe(false)
    expect(store().settingsErrors.liveVoice?.message).toBe('Voice rejected')
    bridge.setVoiceLiveVoice.mockResolvedValue(ok({ ...DEFAULT_SETTINGS, voiceLiveVoice: 'Kore' }))
    expect(await store().setLiveVoice('Kore')).toBe(true)
    expect(store().settingsErrors.liveVoice).toBeUndefined()
  })
})

describe('effectiveProvider (#2931, FR-004, FR-012, research D5)', () => {
  const settings = (patch: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...patch })

  it.each<[string, Partial<Settings>, boolean, VoiceProvider]>([
    ['unset with no key is Local', {}, false, 'local'],
    ['unset with a key is Gemini', {}, true, 'gemini'],
    ['a saved Local stays Local with a key', { voiceLiveProvider: 'local' }, true, 'local'],
    ['a saved Local stays Local with no key', { voiceLiveProvider: 'local' }, false, 'local'],
    ['a saved Gemini stays Gemini with a key', { voiceLiveProvider: 'gemini' }, true, 'gemini'],
    ['a saved Gemini stays Gemini after the key is cleared', { voiceLiveProvider: 'gemini' }, false, 'gemini']
  ])('live_%s', (_name, patch, keySet, expected) => {
    expect(effectiveProvider(settings(patch), keySet, 'live')).toBe(expected)
  })

  it('reads_each_modes_own_saved_choice', () => {
    const mixed = settings({ voiceLiveProvider: 'local', voiceDictationProvider: 'gemini' })
    expect(effectiveProvider(mixed, false, 'live')).toBe('local')
    expect(effectiveProvider(mixed, false, 'dictation')).toBe('gemini')
    expect(effectiveProvider(mixed, true, 'replies')).toBe('gemini')
    expect(effectiveProvider(mixed, false, 'replies')).toBe('local')
  })

  it('with_no_key_every_unset_mode_resolves_to_Local_so_no_Gemini_request_is_made', () => {
    for (const mode of ['live', 'dictation', 'replies'] as const) expect(effectiveProvider(DEFAULT_SETTINGS, false, mode)).toBe('local')
  })
})

describe('voiceReadiness (#3019, FR-P1, US7/AC1)', () => {
  const settings = (patch: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...patch })
  const providerKeys = { dictation: 'voiceDictationProvider', replies: 'voiceRepliesProvider' } as const
  type Row = [provider: VoiceProvider | undefined, keySet: boolean | null, localModelReady: boolean, expected: VoiceReadiness]

  const dictation: Row[] = [
    ['gemini', true, true, 'ready'],
    ['gemini', true, false, 'ready'],
    ['gemini', false, true, 'gemini_missing_key'],
    ['gemini', false, false, 'gemini_missing_key'],
    ['gemini', null, true, 'gemini_missing_key'],
    ['gemini', null, false, 'gemini_missing_key'],
    ['local', true, true, 'ready'],
    ['local', true, false, 'model_missing'],
    ['local', false, true, 'ready'],
    ['local', false, false, 'model_missing'],
    ['local', null, true, 'ready'],
    ['local', null, false, 'model_missing'],
    [undefined, true, true, 'ready'],
    [undefined, true, false, 'ready'],
    [undefined, false, true, 'ready'],
    [undefined, false, false, 'model_missing'],
    [undefined, null, true, 'ready'],
    [undefined, null, false, 'model_missing']
  ]
  const replies: Row[] = dictation.map(([provider, keySet, model, expected]) => [provider, keySet, model, expected === 'model_missing' ? 'tts_model_missing' : expected])

  describe.each([
    ['dictation', dictation],
    ['replies', replies]
  ] as const)('%s', (mode, table) => {
    it.each(table)('provider_%s_keySet_%s_localModelReady_%s_is_%s', (provider, keySet, model, expected) => {
      expect(voiceReadiness(settings(provider ? { [providerKeys[mode]]: provider } : {}), keySet, mode, model)).toBe(expected)
    })
  })

  it('Local_without_its_model_names_the_model_of_its_own_mode', () => {
    expect(voiceReadiness(settings({ voiceDictationProvider: 'local' }), true, 'dictation', false)).toBe('model_missing')
    expect(voiceReadiness(settings({ voiceRepliesProvider: 'local' }), true, 'replies', false)).toBe('tts_model_missing')
  })
})

describe('Gemini voices (#2932, FR-V1 to FR-V6)', () => {
  const voices = [
    { id: 'Kore', displayName: 'Kore', descriptor: 'Firm', stock: true },
    { id: 'Puck', displayName: 'Puck', descriptor: null, stock: true }
  ]

  it('loads_the_prebuilt_voices_in_api_order_and_clears_a_previous_error', async () => {
    bridge.geminiListVoices.mockResolvedValueOnce(fail('gemini_offline'))
    await store().loadVoices()
    expect(store().voicesError?.code).toBe('gemini_offline')
    bridge.geminiListVoices.mockResolvedValueOnce(ok({ voices }))
    await store().loadVoices()
    expect(store().voices).toEqual(voices)
    expect(store().voicesError).toBeNull()
  })

  it('a_failed_reload_keeps_the_last_good_voices', async () => {
    bridge.geminiListVoices.mockResolvedValueOnce(ok({ voices }))
    await store().loadVoices()
    bridge.geminiListVoices.mockResolvedValueOnce(fail('gemini_rate_limited'))
    await store().loadVoices()
    expect(store().voices).toEqual(voices)
    expect(store().voicesError?.code).toBe('gemini_rate_limited')
  })

  it('a_key_change_drops_the_voices_and_a_list_requested_before_it', async () => {
    let release: (value: unknown) => void = () => {}
    bridge.geminiListVoices.mockReturnValueOnce(new Promise((resolve) => { release = resolve }))
    const pending = store().loadVoices()
    bridge.geminiClearKey.mockResolvedValue(ok(undefined))
    await store().clearKey()
    release(ok({ voices }))
    await pending
    expect(store().voices).toBeNull()
  })

  it.each([
    ['addCustomVoice', () => store().addCustomVoice('voice_abc', 'Mine'), bridge.geminiAddCustomVoice, ['voice_abc', 'Mine'], { voiceGeminiCustomVoices: [{ id: 'voice_abc', displayName: 'Mine', status: 'notChecked' as const }] }],
    ['removeCustomVoice', () => store().removeCustomVoice('voice_abc'), bridge.geminiRemoveCustomVoice, ['voice_abc'], { voiceGeminiCustomVoices: [] }],
    ['checkCustomVoices', () => store().checkCustomVoices(), bridge.geminiCheckCustomVoices, [], { voiceGeminiCustomVoices: [{ id: 'voice_abc', displayName: 'Mine', status: 'checked' as const }] }],
    ['setLiveVoice', () => store().setLiveVoice('voice_abc'), bridge.setVoiceLiveVoice, ['voice_abc'], { voiceLiveVoice: 'voice_abc' }]
  ] as const)('%s_applies_the_returned_settings_without_a_refetch', async (_name, act, fn, args, patch) => {
    fn.mockResolvedValue(ok({ ...DEFAULT_SETTINGS, ...patch }))
    expect(await act()).toBe(true)
    expect(fn).toHaveBeenCalledExactlyOnceWith(...args)
    expect(useSettingsStore.getState().settings).toMatchObject(patch)
  })

  it('a_refused_add_keeps_the_settings_and_records_the_backend_message_for_the_form', async () => {
    bridge.geminiAddCustomVoice.mockResolvedValue(fail('invalid-argument', 'Google has no voice with this ID.'))
    expect(await store().addCustomVoice('voice_zzz', 'Ghost')).toBe(false)
    expect(store().settingsErrors.customVoices?.message).toBe('Google has no voice with this ID.')
    expect(useSettingsStore.getState().settings).toBe(DEFAULT_SETTINGS)
    bridge.geminiAddCustomVoice.mockResolvedValue(ok(DEFAULT_SETTINGS))
    await store().addCustomVoice('voice_abc', 'Mine')
    expect(store().settingsErrors.customVoices).toBeUndefined()
  })

  it('a_failed_check_is_recorded_apart_from_the_add_error_and_leaves_the_settings_alone', async () => {
    bridge.geminiCheckCustomVoices.mockResolvedValue(fail('gemini_offline'))
    expect(await store().checkCustomVoices()).toBe(false)
    expect(store().settingsErrors.customVoicesCheck?.code).toBe('gemini_offline')
    expect(store().settingsErrors.customVoices).toBeUndefined()
    expect(useSettingsStore.getState().settings).toBe(DEFAULT_SETTINGS)
  })

  it('setLiveFallbackVoice_sends_the_prebuilt_name_and_commits_the_returned_settings_under_its_own_error_key', async () => {
    bridge.setVoiceLiveFallbackVoice.mockResolvedValueOnce(ok({ ...DEFAULT_SETTINGS, voiceLiveFallbackVoice: 'Kore' }))
    expect(await store().setLiveFallbackVoice('Kore')).toBe(true)
    expect(bridge.setVoiceLiveFallbackVoice).toHaveBeenCalledExactlyOnceWith('Kore')
    expect(useSettingsStore.getState().settings.voiceLiveFallbackVoice).toBe('Kore')
    bridge.setVoiceLiveFallbackVoice.mockResolvedValueOnce(fail('gemini_voice_list_not_loaded' as IpcErrorCode, "The voice list isn't loaded yet."))
    expect(await store().setLiveFallbackVoice('Puck')).toBe(false)
    expect(store().settingsErrors.liveFallbackVoice?.message).toBe("The voice list isn't loaded yet.")
    expect(store().settingsErrors.liveVoice).toBeUndefined()
    expect(useSettingsStore.getState().settings.voiceLiveFallbackVoice).toBe('Kore')
  })

  it('has_no_separate_replies_voice_action_because_the_one_voice_is_setLiveVoice', () => {
    expect(store()).not.toHaveProperty('setRepliesVoice')
  })

  describe('the voice list load state (#3046, FR-011.2)', () => {
    it('starts_loading_and_becomes_ready_with_the_list', async () => {
      expect(store().loadState).toBe('loading')
      bridge.geminiListVoices.mockResolvedValueOnce(ok({ voices }))
      await store().loadVoices()
      expect(store().loadState).toBe('ready')
    })

    it('a_failed_fetch_is_failed_with_the_typed_error_and_keeps_the_last_good_list', async () => {
      bridge.geminiListVoices.mockResolvedValueOnce(ok({ voices }))
      await store().loadVoices()
      bridge.geminiListVoices.mockResolvedValueOnce(fail('gemini_offline'))
      await store().loadVoices()
      expect(store().loadState).toBe('failed')
      expect(store().voicesError?.code).toBe('gemini_offline')
      expect(store().voices).toEqual(voices)
    })

    it('a_known_missing_key_is_no_key_without_a_fetch', async () => {
      bridge.geminiKeyStatus.mockResolvedValueOnce(ok({ set: false }))
      await store().refreshKeyStatus()
      await store().loadVoices()
      expect(store().loadState).toBe('no-key')
      expect(store().voicesError).toBeNull()
      expect(bridge.geminiListVoices).not.toHaveBeenCalled()
    })

    it('a_missing_key_answer_for_an_unread_key_status_is_no_key_not_a_failure', async () => {
      bridge.geminiListVoices.mockResolvedValueOnce(fail('gemini_missing_key'))
      await store().loadVoices()
      expect(store().loadState).toBe('no-key')
    })

    it('saving_a_key_reloads_the_list_without_the_picker_asking', async () => {
      bridge.geminiSetKey.mockResolvedValue(ok({ set: true }))
      bridge.geminiListVoices.mockResolvedValue(ok({ voices }))
      await store().saveKey('AIza-key')
      await vi.waitFor(() => expect(store().loadState).toBe('ready'))
      expect(store().voices).toEqual(voices)
      expect(bridge.geminiListVoices).toHaveBeenCalledOnce()
    })

    it('clearing_the_key_drops_the_list_and_reads_no_key_without_a_fetch', async () => {
      bridge.geminiListVoices.mockResolvedValueOnce(ok({ voices }))
      await store().loadVoices()
      bridge.geminiClearKey.mockResolvedValue(ok({ set: false }))
      await store().clearKey()
      expect(store().voices).toBeNull()
      expect(store().loadState).toBe('no-key')
      expect(bridge.geminiListVoices).toHaveBeenCalledOnce()
    })

    it('reloadVoices_shows_loading_while_it_retries_then_settles_on_the_new_answer', async () => {
      bridge.geminiListVoices.mockResolvedValueOnce(fail('gemini_offline'))
      await store().loadVoices()
      let release: (value: unknown) => void = () => {}
      const gate = new Promise<unknown>((resolve) => {
        release = resolve
      })
      bridge.geminiListVoices.mockReturnValueOnce(gate)
      const pending = store().reloadVoices()
      expect(store().loadState).toBe('loading')
      expect(store().voicesError).toBeNull()
      release(ok({ voices }))
      await pending
      expect(store().loadState).toBe('ready')
    })
  })

  it('audition_plays_the_voice_and_records_a_failure_without_touching_the_saved_voice_or_provider', async () => {
    bridge.geminiAudition.mockResolvedValueOnce(fail('gemini_missing_key'))
    expect(await store().auditionVoice('Kore')).toBe(false)
    expect(store().auditionError?.code).toBe('gemini_missing_key')
    bridge.geminiAudition.mockResolvedValueOnce(ok({ replyId: 'audition-1' }))
    expect(await store().auditionVoice(null)).toBe(true)
    expect(bridge.geminiAudition).toHaveBeenLastCalledWith(null)
    expect(store().auditionError).toBeNull()
    expect(useSettingsStore.getState().settings).toBe(DEFAULT_SETTINGS)
  })

  it('an_audition_failure_recorded_while_the_call_is_pending_survives_an_ok_result', async () => {
    let finish: (result: unknown) => void = () => undefined
    bridge.geminiAudition.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    const pending = store().auditionVoice('Kore')
    store().recordAuditionFailure({ code: 'gemini_error', message: 'refused' })
    finish(ok({ replyId: 'audition-2' }))
    expect(await pending).toBe(true)
    expect(store().auditionError?.code).toBe('gemini_error')
  })

  describe('cancelling a sample stops it by its own reply id (#3046)', () => {
    it('remembers_the_replyId_the_audition_call_returned', async () => {
      bridge.geminiAudition.mockResolvedValueOnce(ok({ replyId: 'audition-5' }))
      await store().auditionVoice('Kore')
      expect(store().auditionReplyId).toBe('audition-5')
      expect(bridge.stopSpeaking).not.toHaveBeenCalled()
    })

    it('a_cancel_after_the_id_is_known_sends_the_scoped_stop_at_once_and_forgets_the_sample', async () => {
      bridge.geminiAudition.mockResolvedValueOnce(ok({ replyId: 'audition-5' }))
      await store().auditionVoice('Kore')
      store().cancelAudition()
      expect(bridge.stopSpeaking).toHaveBeenCalledExactlyOnceWith('audition-5')
      expect(store().auditionReplyId).toBeNull()
    })

    it('a_cancel_while_the_call_is_in_flight_sends_the_scoped_stop_when_the_id_comes_back', async () => {
      let finish: (result: unknown) => void = () => undefined
      bridge.geminiAudition.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
      const pending = store().auditionVoice('Kore')
      store().cancelAudition()
      expect(bridge.stopSpeaking).not.toHaveBeenCalled()
      finish(ok({ replyId: 'audition-6' }))
      await pending
      expect(bridge.stopSpeaking).toHaveBeenCalledExactlyOnceWith('audition-6')
      expect(store().auditionReplyId).toBeNull()
    })

    it('a_sample_returned_after_a_cancel_reports_not_started_so_no_button_shows_Stop_for_it', async () => {
      let finish: (result: unknown) => void = () => undefined
      bridge.geminiAudition.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
      const pending = store().auditionVoice('Kore')
      store().cancelAudition()
      finish(ok({ replyId: 'audition-8' }))
      expect(await pending).toBe(false)
      expect(bridge.stopSpeaking).toHaveBeenCalledExactlyOnceWith('audition-8')
      expect(store().auditionReplyId).toBeNull()
      expect(store().auditionError).toBeNull()
    })

    it('a_call_that_fails_after_a_cancel_reports_not_started_with_no_stop_and_no_error', async () => {
      let rejectCall: (reason: unknown) => void = () => undefined
      bridge.geminiAudition.mockReturnValueOnce(new Promise((_resolve, reject) => (rejectCall = reject)))
      const pending = store().auditionVoice('Kore')
      store().cancelAudition()
      rejectCall(new Error('ipc closed'))
      expect(await pending).toBe(false)
      expect(bridge.stopSpeaking).not.toHaveBeenCalled()
      expect(store().auditionError).toBeNull()
      expect(store().auditionReplyId).toBeNull()
    })

    it('a_typed_failure_returned_after_a_cancel_shows_no_error_for_the_sample_the_user_already_left', async () => {
      let finish: (result: unknown) => void = () => undefined
      bridge.geminiAudition.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
      const pending = store().auditionVoice('Kore')
      store().cancelAudition()
      finish({ ok: false, error: { code: 'gemini_offline', message: 'offline' } })
      expect(await pending).toBe(false)
      expect(store().auditionError).toBeNull()
    })

    it('cancelling_with_no_sample_sends_no_stop_at_all_so_an_ordinary_reply_is_never_stopped', () => {
      store().cancelAudition()
      expect(bridge.stopSpeaking).not.toHaveBeenCalled()
    })

    it('a_second_cancel_does_not_stop_the_same_sample_twice', async () => {
      bridge.geminiAudition.mockResolvedValueOnce(ok({ replyId: 'audition-7' }))
      await store().auditionVoice('Kore')
      store().cancelAudition()
      store().cancelAudition()
      expect(bridge.stopSpeaking).toHaveBeenCalledOnce()
    })
  })
})
