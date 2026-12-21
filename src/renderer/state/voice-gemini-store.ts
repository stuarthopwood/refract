import { create } from 'zustand'
import type { IpcError, Result } from '../../shared/ipc'
import type { GeminiModelList, GeminiThinkingLevel, Settings, VoiceMode, VoiceProvider } from '../../shared/model'
import type { GeminiVoice } from '../../shared/gemini-voice'
import { useSettingsStore } from './settings-store'
import { voiceApi } from './voice-api'

const PROVIDER_KEYS = { live: 'voiceLiveProvider', dictation: 'voiceDictationProvider', replies: 'voiceRepliesProvider' } as const satisfies Record<VoiceMode, keyof Settings>

/** The provider a mode uses (mirrors the Rust rule): a saved choice stands; an unset mode follows the key. */
export function effectiveProvider(settings: Settings, keySet: boolean, mode: VoiceMode): VoiceProvider {
  return settings[PROVIDER_KEYS[mode]] ?? (keySet ? 'gemini' : 'local')
}

export type VoiceReadiness = 'ready' | 'model_missing' | 'tts_model_missing' | 'gemini_missing_key'

/** Whether a mode can run now (mirrors the Rust readiness rule): Gemini needs only a saved key, Local needs its own model; `keySet` null (unread) is not a key. Live has no readiness: it is gated at start. */
export function voiceReadiness(settings: Settings, keySet: boolean | null, mode: 'dictation' | 'replies', localModelReady: boolean): VoiceReadiness {
  if (effectiveProvider(settings, keySet === true, mode) === 'gemini') return keySet === true ? 'ready' : 'gemini_missing_key'
  if (localModelReady) return 'ready'
  return mode === 'replies' ? 'tts_model_missing' : 'model_missing'
}

/** Where the voice list stands, for the one picker. */
export type VoiceListLoadState = 'loading' | 'no-key' | 'failed' | 'ready'

/** Renderer-only Gemini state; the key itself is never held here after `setKey` resolves. */
interface VoiceGeminiState {
  /** `null` until the first status read. */
  keySet: boolean | null
  /** The last failed status read; kept apart from `keyError` so a rejected save never reads as an unknown status. */
  keyStatusError: IpcError | null
  /** The last failed save or clear of the key. */
  keyError: IpcError | null
  /** Bumped by every key save or clear: a model list requested before one is dropped, and a view reloads lists after it. */
  keyEpoch: number
  /** Last known good list per mode; a failed refresh keeps it. */
  models: Partial<Record<VoiceMode, GeminiModelList>>
  errors: Partial<Record<VoiceMode, IpcError>>
  /** The last failed settings save per field; a later successful save of that field clears it. */
  settingsErrors: Partial<Record<GeminiSettingsErrorKey, IpcError>>
  /** Last known good prebuilt voices, in API order; `null` until loaded and after a key change. */
  voices: GeminiVoice[] | null
  voicesError: IpcError | null
  /** `no-key` when no Gemini key is saved, `failed` with `voicesError` after a failed fetch, `ready` once listed; `loading` between a key change or Retry and the answer. */
  loadState: VoiceListLoadState
  /** The last failed audition; kept apart from the saved voice, which an audition never changes. */
  auditionError: IpcError | null
  /** The reply id of the last sample the host accepted, until it is cancelled. */
  auditionReplyId: string | null
  /** Bumped by every cancel, so a Play sample call still in flight can tell it was cancelled. */
  auditionEpoch: number
  /** The "Use local this time" flag; the next request for that mode consumes it. */
  localOnce: Partial<Record<VoiceMode, true>>
  refreshKeyStatus(): Promise<void>
  saveKey(key: string): Promise<boolean>
  clearKey(): Promise<boolean>
  loadModels(mode: VoiceMode): Promise<void>
  setProvider(mode: VoiceMode, provider: VoiceProvider | null): Promise<boolean>
  setModel(mode: VoiceMode, model: string | null): Promise<boolean>
  setThinkingLevel(level: GeminiThinkingLevel): Promise<boolean>
  setLiveVoice(voice: string): Promise<boolean>
  /** The prebuilt voice Live uses while the main voice is custom. */
  setLiveFallbackVoice(voice: string): Promise<boolean>
  setPersona(persona: string): Promise<boolean>
  /** Fetches the list; a known-missing key reads `no-key` without a request. */
  loadVoices(): Promise<void>
  /** The Retry: clears the error, shows `loading`, then fetches. */
  reloadVoices(): Promise<void>
  addCustomVoice(id: string, displayName: string): Promise<boolean>
  removeCustomVoice(id: string): Promise<boolean>
  checkCustomVoices(): Promise<boolean>
  /** Plays the fixed sample in `voiceId` (`null` is the default voice); true once playback started. */
  auditionVoice(voiceId: string | null): Promise<boolean>
  /** Records a sample whose synthesis failed after the audition started; the call's own result cannot carry it. */
  recordAuditionFailure(error: IpcError): void
  /** Stops the sample the last Play sample started, by its reply id; one still being requested is stopped the moment its id comes back. Never stops another reply. */
  cancelAudition(): void
  /** Not a hook: the name follows the contract; call it from an event handler. */
  useLocalThisTime(mode: VoiceMode): void
  /** True once after `useLocalThisTime(mode)`, then false. */
  consumeLocalOnce(mode: VoiceMode): boolean
  /** Resolves the provider for one request: consumes the one-shot Local flag, records a typed error and returns `null` on failure. */
  resolveProvider(mode: VoiceMode): Promise<VoiceProvider | null>
}

/** Where a failed settings save shows inline: a mode row (provider or model), the thinking level, the Live voice or the persona. */
export type GeminiSettingsErrorKey = VoiceMode | 'thinking' | 'liveVoice' | 'liveFallbackVoice' | 'persona' | 'customVoices' | 'customVoicesCheck'

type SettingsErrors = Partial<Record<GeminiSettingsErrorKey, IpcError>>

/** Stores a saved settings object, or records the failure under `key` so the field shows it inline. */
function commitSettings(
  key: GeminiSettingsErrorKey,
  result: Result<Settings> | undefined,
  set: (patch: (state: VoiceGeminiState) => Partial<VoiceGeminiState>) => void
): boolean {
  if (!result) return false
  if (result.ok) {
    useSettingsStore.setState({ settings: result.value })
    set((state) => {
      const { [key]: _removed, ...rest } = state.settingsErrors
      return { settingsErrors: rest }
    })
  } else {
    set((state): { settingsErrors: SettingsErrors } => ({ settingsErrors: { ...state.settingsErrors, [key]: result.error } }))
  }
  return result.ok
}

function without<T>(record: Partial<Record<VoiceMode, T>>, mode: VoiceMode): Partial<Record<VoiceMode, T>> {
  const { [mode]: _removed, ...rest } = record
  return rest
}

/** A key change settles every refused provider switch; thinking and persona save failures are unrelated to it. */
function withoutModeErrors({ live: _live, dictation: _dictation, replies: _replies, ...rest }: SettingsErrors): SettingsErrors {
  return rest
}

export const useVoiceGeminiStore = create<VoiceGeminiState>((set, get) => ({
  keySet: null,
  keyStatusError: null,
  keyError: null,
  keyEpoch: 0,
  models: {},
  errors: {},
  settingsErrors: {},
  voices: null,
  voicesError: null,
  loadState: 'loading',
  auditionError: null,
  auditionReplyId: null,
  auditionEpoch: 0,
  localOnce: {},

  refreshKeyStatus: async () => {
    const epoch = get().keyEpoch
    const result = await voiceApi()?.geminiKeyStatus()
    if (get().keyEpoch !== epoch) return
    if (result?.ok) set({ keySet: result.value.set, keyStatusError: null })
    else if (result) set({ keyStatusError: result.error })
  },

  saveKey: async (key) => {
    const result = await voiceApi()?.geminiSetKey(key)
    if (!result) return false
    if (result.ok) {
      set((state) => ({ keySet: true, keyError: null, keyStatusError: null, errors: {}, voices: null, voicesError: null, loadState: 'loading', settingsErrors: withoutModeErrors(state.settingsErrors), keyEpoch: state.keyEpoch + 1 }))
      void get().loadVoices()
    } else set({ keyError: result.error })
    return result.ok
  },

  clearKey: async () => {
    const result = await voiceApi()?.geminiClearKey()
    if (!result) return false
    if (result.ok) set((state) => ({ keySet: false, keyError: null, keyStatusError: null, models: {}, errors: {}, voices: null, voicesError: null, loadState: 'no-key', settingsErrors: withoutModeErrors(state.settingsErrors), keyEpoch: state.keyEpoch + 1 }))
    else set({ keyError: result.error })
    return result.ok
  },

  loadModels: async (mode) => {
    const epoch = get().keyEpoch
    const result = await voiceApi()?.geminiListModels(mode)
    if (!result || get().keyEpoch !== epoch) return
    if (result.ok) set((state) => ({ models: { ...state.models, [mode]: result.value }, errors: without(state.errors, mode) }))
    else set((state) => ({ errors: { ...state.errors, [mode]: result.error } }))
  },

  // A refused switch lands in `settingsErrors`: the provider stays Local, and only that error shows while Local.
  // The model error is hidden while Local, so a mode that just became Gemini reloads its list (or its error) unless a good one is held.
  setProvider: async (mode, provider) => {
    const result = await voiceApi()?.setProvider(mode, provider)
    const hadError = get().errors[mode] !== undefined
    if (result?.ok) set((state) => ({ errors: without(state.errors, mode) }))
    const committed = commitSettings(mode, result, set)
    const { keySet, models } = get()
    if (committed && keySet === true && effectiveProvider(useSettingsStore.getState().settings, true, mode) === 'gemini' && (hadError || !models[mode])) {
      await get().loadModels(mode)
    }
    return committed
  },

  setModel: async (mode, model) => commitSettings(mode, await voiceApi()?.setModel(mode, model), set),
  setThinkingLevel: async (level) => commitSettings('thinking', await voiceApi()?.setThinkingLevel(level), set),
  setLiveVoice: async (voice) => commitSettings('liveVoice', await voiceApi()?.setVoiceLiveVoice(voice), set),
  setLiveFallbackVoice: async (voice) => commitSettings('liveFallbackVoice', await voiceApi()?.setVoiceLiveFallbackVoice(voice), set),
  setPersona: async (persona) => commitSettings('persona', await voiceApi()?.setPersona(persona), set),

  loadVoices: async () => {
    const epoch = get().keyEpoch
    if (get().keySet === false) {
      set({ voices: null, voicesError: null, loadState: 'no-key' })
      return
    }
    const result = await voiceApi()?.geminiListVoices()
    if (!result || get().keyEpoch !== epoch) return
    if (result.ok) set({ voices: result.value.voices, voicesError: null, loadState: 'ready' })
    else if (result.error.code === 'gemini_missing_key') set({ voices: null, voicesError: null, loadState: 'no-key' })
    else set({ voicesError: result.error, loadState: 'failed' })
  },

  reloadVoices: async () => {
    set({ voicesError: null, loadState: 'loading' })
    await get().loadVoices()
  },

  addCustomVoice: async (id, displayName) => commitSettings('customVoices', await voiceApi()?.geminiAddCustomVoice(id, displayName), set),
  removeCustomVoice: async (id) => commitSettings('customVoices', await voiceApi()?.geminiRemoveCustomVoice(id), set),
  checkCustomVoices: async () => commitSettings('customVoicesCheck', await voiceApi()?.geminiCheckCustomVoices(), set),

  // The previous failure is cleared on press, not on the result, so a failure event that lands while the call is pending is not wiped.
  auditionVoice: async (voiceId) => {
    set({ auditionError: null, auditionReplyId: null })
    const epoch = get().auditionEpoch
    let result
    try {
      result = await voiceApi()?.geminiAudition(voiceId)
    } catch (error) {
      if (get().auditionEpoch !== epoch) return false
      throw error
    }
    // A voice change during the call already asked to cancel: the user left this sample, so its late reply is stopped by id,
    // reports not started (the button must not show Stop for it) and surfaces no failure.
    if (get().auditionEpoch !== epoch) {
      if (result?.ok) void voiceApi()?.stopSpeaking(result.value.replyId)
      return false
    }
    if (!result) return false
    if (!result.ok) {
      set({ auditionError: result.error })
      return false
    }
    set({ auditionReplyId: result.value.replyId })
    return true
  },

  cancelAudition: () => {
    const pending = get().auditionReplyId
    set(pending === null ? { auditionEpoch: get().auditionEpoch + 1 } : { auditionEpoch: get().auditionEpoch + 1, auditionReplyId: null })
    if (pending !== null) void voiceApi()?.stopSpeaking(pending)
  },

  recordAuditionFailure: (error) => set({ auditionError: error }),

  useLocalThisTime: (mode) => set((state) => ({ localOnce: { ...state.localOnce, [mode]: true }, errors: without(state.errors, mode) })),

  consumeLocalOnce: (mode) => {
    const once = get().localOnce[mode] === true
    if (once) set((state) => ({ localOnce: without(state.localOnce, mode) }))
    return once
  },

  resolveProvider: async (mode) => {
    const once = get().consumeLocalOnce(mode)
    const result = await voiceApi()?.geminiResolveProvider(mode, once)
    if (!result) return null
    if (result.ok) {
      set((state) => ({ errors: without(state.errors, mode) }))
      return result.value.provider
    }
    set((state) => ({ errors: { ...state.errors, [mode]: result.error } }))
    return null
  }
}))
