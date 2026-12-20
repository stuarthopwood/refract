// One voice mode's Local | Gemini choice, its model picker, and the inline error with the one-shot "Use local this time"
// (or Download model when Local has no model to run).
import { InlineStatus } from '@/components/InlineStatus'
import { OptionSelect } from '@/components/OptionSelect'
import { RecommendedBadge } from '@/components/RecommendedBadge'
import { SettingRow } from '@/components/settings/SettingRow'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useSettingsStore } from '@/state'
import { effectiveProvider, useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { useVoiceStore } from '@/state/voice-store'
import type { VoiceProvider } from '../../../shared/model'
import { GEMINI_NO_KEY_REASON, geminiFailureText, type VoiceModeDescriptor } from './gemini-voice-text'

/** Shown when the key reports no model for this mode; it is not an error. */
const GEMINI_NO_MODELS_TEXT = 'No speech models were reported for this key'

export function GeminiModeRow({ descriptor }: { descriptor: VoiceModeDescriptor }) {
  const { mode, label, description } = descriptor
  const id = `gemini-provider-${mode}`
  const keySet = useVoiceGeminiStore((state) => state.keySet === true)
  const provider = useSettingsStore((state) => effectiveProvider(state.settings, keySet, mode))
  const model = useSettingsStore((state) => state.settings[descriptor.modelKey] ?? null)
  const list = useVoiceGeminiStore((state) => state.models[mode])
  const error = useVoiceGeminiStore((state) => state.errors[mode])
  const settingsError = useVoiceGeminiStore((state) => state.settingsErrors[mode])
  const localOnce = useVoiceGeminiStore((state) => state.localOnce[mode] === true)
  const setProvider = useVoiceGeminiStore((state) => state.setProvider)
  const setModel = useVoiceGeminiStore((state) => state.setModel)
  const useLocalThisTime = useVoiceGeminiStore((state) => state.useLocalThisTime)
  const modelKind = mode === 'replies' ? 'tts' : 'stt'
  const localState = useVoiceStore((state) => (modelKind === 'tts' ? state.status?.tts.model : state.status?.model))
  const download = useVoiceStore((state) => state.download)
  const localModelMissing = localState !== undefined && localState !== 'ready'
  const options = list?.models.map((entry) => entry.id) ?? []
  const names = new Map(list?.models.map((entry) => [entry.id, entry.displayName]))
  const latest = new Set(list?.models.filter((entry) => entry.latest).map((entry) => entry.id))
  const noModels = list !== undefined && list.models.length === 0
  const unlisted = Boolean(list && model && !options.includes(model))
  const defaultName = list?.defaultModelId ? (names.get(list.defaultModelId) ?? list.defaultModelId) : null

  const geminiError = provider === 'gemini' ? error : undefined
  // One button whose label and handler follow the Local model, so keyboard focus survives the swap; aria-disabled (not disabled) keeps it focusable while the download runs.
  const downloading = localState === 'downloading' || localState === 'verifying'
  const fallbackText = downloading ? 'Downloading…' : localModelMissing ? 'Download model' : 'Use local this time'
  const fallbackAria = downloading ? `Downloading model for ${label}` : localModelMissing ? `Download model for ${label}` : `Use local this time for ${label}`

  return (
    <SettingRow
      id={id}
      label={label}
      labelAsText
      layout="stacked"
      description={description}
      note={
        <div className="flex flex-col items-start gap-1">
          {!keySet && (
            <InlineStatus id={`${id}-no-key`} tone="info" density="compact" className="px-0">
              {GEMINI_NO_KEY_REASON}
            </InlineStatus>
          )}
          {provider === 'gemini' && noModels && (
            <InlineStatus id={`${id}-no-models`} tone="info" density="compact" className="px-0">
              {GEMINI_NO_MODELS_TEXT}
            </InlineStatus>
          )}
          {settingsError && (
            <InlineStatus tone="error" density="compact" className="px-0">
              {geminiFailureText(settingsError)}
            </InlineStatus>
          )}
          {geminiError && (
            <InlineStatus tone="error" density="compact" className="px-0">
              {geminiFailureText(geminiError)}
            </InlineStatus>
          )}
          {geminiError && (
            <Button
              key="gemini-fallback"
              id={`gemini-fallback-${mode}`}
              variant="ghost"
              size="sm"
              aria-label={fallbackAria}
              aria-disabled={downloading || undefined}
              aria-busy={downloading || undefined}
              onClick={() => {
                if (downloading) return
                if (localModelMissing) void download(modelKind)
                else useLocalThisTime(mode)
              }}
            >
              {fallbackText}
            </Button>
          )}
          {localOnce && !geminiError && (
            <InlineStatus tone="notice" density="compact" className="px-0">
              The next request uses Local.
            </InlineStatus>
          )}
        </div>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          type="single"
          variant="segmented"
          value={provider}
          onValueChange={(next) => {
            if (next === 'local' || next === 'gemini') void setProvider(mode, next satisfies VoiceProvider)
          }}
          aria-labelledby={`${id}-label`}
          aria-describedby={keySet ? `${id}-description` : `${id}-description ${id}-no-key`}
        >
          <ToggleGroupItem id={`${id}-local`} value="local">
            Local
          </ToggleGroupItem>
          <ToggleGroupItem id={`${id}-gemini`} value="gemini" disabled={!keySet}>
            Gemini
          </ToggleGroupItem>
        </ToggleGroup>
        {provider === 'gemini' && (
          <OptionSelect
            label={`${label} Gemini model`}
            anyLabel={defaultName ? `Default (${defaultName})` : 'Default'}
            value={model}
            options={model && !options.includes(model) ? [model, ...options] : options}
            optionLabel={(option) => (unlisted && option === model ? `${option} (no longer listed)` : (names.get(option) ?? option))}
            optionMarker={(option) => (latest.has(option) ? <RecommendedBadge label="Latest" /> : null)}
            onChange={(next) => void setModel(mode, next)}
          />
        )}
      </div>
    </SettingRow>
  )
}
