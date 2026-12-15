// One voice mode's Local | Gemini choice, its model picker, and the inline error with the one-shot "Use local this time".
import { InlineStatus } from '@/components/InlineStatus'
import { OptionSelect } from '@/components/OptionSelect'
import { SettingRow } from '@/components/settings/SettingRow'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useSettingsStore } from '@/state'
import { effectiveProvider, useVoiceGeminiStore } from '@/state/voice-gemini-store'
import type { VoiceProvider } from '../../../shared/model'
import { GEMINI_NO_KEY_REASON, geminiErrorText, type VoiceModeDescriptor } from './gemini-voice-text'

export function GeminiModeRow({ descriptor }: { descriptor: VoiceModeDescriptor }) {
  const { mode, label, description } = descriptor
  const id = `gemini-provider-${mode}`
  const keySet = useVoiceGeminiStore((state) => state.keySet === true)
  const provider = useSettingsStore((state) => effectiveProvider(state.settings, keySet, mode))
  const model = useSettingsStore((state) => state.settings[descriptor.modelKey] ?? null)
  const list = useVoiceGeminiStore((state) => state.models[mode])
  const error = useVoiceGeminiStore((state) => state.errors[mode])
  const localOnce = useVoiceGeminiStore((state) => state.localOnce[mode] === true)
  const setProvider = useVoiceGeminiStore((state) => state.setProvider)
  const setModel = useVoiceGeminiStore((state) => state.setModel)
  const useLocalThisTime = useVoiceGeminiStore((state) => state.useLocalThisTime)
  const options = list?.models.map((entry) => entry.id) ?? []
  const names = new Map(list?.models.map((entry) => [entry.id, entry.displayName]))
  const unlisted = Boolean(list && model && !options.includes(model))
  const defaultName = list?.defaultModelId ? (names.get(list.defaultModelId) ?? list.defaultModelId) : null

  return (
    <SettingRow
      id={id}
      label={label}
      labelAsText
      layout="stacked"
      description={description}
      note={
        <div role="status" aria-live="polite" className="flex flex-col items-start gap-1">
          {!keySet && (
            <InlineStatus tone="info" density="compact" className="px-0">
              {GEMINI_NO_KEY_REASON}
            </InlineStatus>
          )}
          {error && (
            <>
              <InlineStatus tone="error" density="compact" className="px-0">
                {geminiErrorText(error)}
              </InlineStatus>
              <Button variant="ghost" size="sm" onClick={() => useLocalThisTime(mode)}>
                Use local this time
              </Button>
            </>
          )}
          {localOnce && !error && (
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
          aria-describedby={`${id}-description`}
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
            onChange={(next) => void setModel(mode, next)}
          />
        )}
      </div>
    </SettingRow>
  )
}
