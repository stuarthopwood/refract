import { create } from 'zustand'
import type { IpcError, Result } from '../../shared/ipc'
import type { GeminiModelList, GeminiThinkingLevel, Settings, VoiceMode, VoiceProvider } from '../../shared/model'
import { notify } from './notify'
import { useSettingsStore } from './settings-store'
import { voiceApi } from './voice-store'

const PROVIDER_KEYS = { live: 'voiceLiveProvider', dictation: 'voiceDictationProvider', replies: 'voiceRepliesProvider' } as const satisfies Record<VoiceMode, keyof Settings>

/** The provider a mode uses (mirrors the Rust rule): a saved choice stands; an unset mode follows the key. */
export function effectiveProvider(settings: Settings, keySet: boolean, mode: VoiceMode): VoiceProvider {
  return settings[PROVIDER_KEYS[mode]] ?? (keySet ? 'gemini' : 'local')
}

/** Renderer-only Gemini state; the key itself is never held here after `setKey` resolves. */
interface VoiceGeminiState {
  /** `null` until the first status read. */
  keySet: boolean | null
  keyError: IpcError | null
  /** Last known good list per mode; a failed refresh keeps it. */
  models: Partial<Record<VoiceMode, GeminiModelList>>
  errors: Partial<Record<VoiceMode, IpcError>>
  /** The "Use local this time" flag; the next request for that mode consumes it. */
  localOnce: Partial<Record<VoiceMode, true>>
  refreshKeyStatus(): Promise<void>
  saveKey(key: string): Promise<boolean>
  clearKey(): Promise<boolean>
  loadModels(mode: VoiceMode): Promise<void>
  setProvider(mode: VoiceMode, provider: VoiceProvider | null): Promise<boolean>
  setModel(mode: VoiceMode, model: string | null): Promise<boolean>
  setThinkingLevel(level: GeminiThinkingLevel): Promise<boolean>
  setPersona(persona: string): Promise<boolean>
  /** Not a hook: the name follows the contract; call it from an event handler. */
  useLocalThisTime(mode: VoiceMode): void
  /** True once after `useLocalThisTime(mode)`, then false. */
  consumeLocalOnce(mode: VoiceMode): boolean
  /** Resolves the provider for one request: consumes the one-shot Local flag, records a typed error and returns `null` on failure. */
  resolveProvider(mode: VoiceMode): Promise<VoiceProvider | null>
}

function commitSettings(result: Result<Settings> | undefined): boolean {
  if (!result) return false
  if (result.ok) useSettingsStore.setState({ settings: result.value })
  else notify(result.error)
  return result.ok
}

function without<T>(record: Partial<Record<VoiceMode, T>>, mode: VoiceMode): Partial<Record<VoiceMode, T>> {
  const { [mode]: _removed, ...rest } = record
  return rest
}

export const useVoiceGeminiStore = create<VoiceGeminiState>((set, get) => ({
  keySet: null,
  keyError: null,
  models: {},
  errors: {},
  localOnce: {},

  refreshKeyStatus: async () => {
    const result = await voiceApi()?.geminiKeyStatus()
    if (result?.ok) set({ keySet: result.value.set, keyError: null })
    else if (result) set({ keyError: result.error })
  },

  saveKey: async (key) => {
    const result = await voiceApi()?.geminiSetKey(key)
    if (!result) return false
    if (result.ok) set({ keySet: true, keyError: null, errors: {} })
    else set({ keyError: result.error })
    return result.ok
  },

  clearKey: async () => {
    const result = await voiceApi()?.geminiClearKey()
    if (!result) return false
    if (result.ok) set({ keySet: false, keyError: null, models: {}, errors: {} })
    else set({ keyError: result.error })
    return result.ok
  },

  loadModels: async (mode) => {
    const result = await voiceApi()?.geminiListModels(mode)
    if (!result) return
    if (result.ok) set((state) => ({ models: { ...state.models, [mode]: result.value }, errors: without(state.errors, mode) }))
    else set((state) => ({ errors: { ...state.errors, [mode]: result.error } }))
  },

  setProvider: async (mode, provider) => {
    const result = await voiceApi()?.setProvider(mode, provider)
    if (result && !result.ok && result.error.code.startsWith('gemini_')) set((state) => ({ errors: { ...state.errors, [mode]: result.error } }))
    else if (result?.ok) set((state) => ({ errors: without(state.errors, mode) }))
    return commitSettings(result)
  },

  setModel: async (mode, model) => commitSettings(await voiceApi()?.setModel(mode, model)),
  setThinkingLevel: async (level) => commitSettings(await voiceApi()?.setThinkingLevel(level)),
  setPersona: async (persona) => commitSettings(await voiceApi()?.setPersona(persona)),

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
