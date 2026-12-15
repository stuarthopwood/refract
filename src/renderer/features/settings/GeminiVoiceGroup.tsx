// Settings > Voice > Gemini cloud voice (#2931): key, a Local | Gemini choice per mode, the Live thinking level, and the privacy notice.
import { useEffect } from 'react'
import { ExternalLink } from '@/components/ExternalLink'
import { InlineStatus } from '@/components/InlineStatus'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useSettingsStore } from '@/state'
import { effectiveProvider, useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { GeminiKeyRow } from './GeminiKeyRow'
import { GeminiModeRow } from './GeminiModeRow'
import { anyModeUsesGemini, GEMINI_PRIVACY_NOTICE, GEMINI_TERMS_URL, THINKING_LEVELS, VOICE_MODES } from './gemini-voice-text'

export function GeminiVoiceGroup() {
  const keySet = useVoiceGeminiStore((state) => state.keySet)
  const usesGemini = useSettingsStore((state) => anyModeUsesGemini(state.settings, keySet === true))
  const liveGemini = useSettingsStore((state) => effectiveProvider(state.settings, keySet === true, 'live') === 'gemini')
  const thinking = useSettingsStore((state) => state.settings.voiceLiveThinkingLevel ?? 'minimal')
  const refreshKeyStatus = useVoiceGeminiStore((state) => state.refreshKeyStatus)
  const loadModels = useVoiceGeminiStore((state) => state.loadModels)
  const setThinkingLevel = useVoiceGeminiStore((state) => state.setThinkingLevel)

  useEffect(() => {
    void refreshKeyStatus()
  }, [refreshKeyStatus])
  useEffect(() => {
    if (keySet === true) for (const { mode } of VOICE_MODES) void loadModels(mode)
  }, [keySet, loadModels])

  return (
    <SettingsGroup title="Gemini cloud voice">
      <GeminiKeyRow />
      {usesGemini && (
        <InlineStatus tone="info" density="compact" data-testid="gemini-privacy-notice">
          {GEMINI_PRIVACY_NOTICE}{' '}
          <ExternalLink href={GEMINI_TERMS_URL} className="underline">
            Gemini API terms
          </ExternalLink>
        </InlineStatus>
      )}
      {VOICE_MODES.map((descriptor) => (
        <GeminiModeRow key={descriptor.mode} descriptor={descriptor} />
      ))}
      {liveGemini && (
        <SettingRow id="gemini-thinking" label="Live thinking level" labelAsText layout="stacked" description="How much Gemini reasons before it answers in Live conversation. Lower is faster.">
          <ToggleGroup
            type="single"
            variant="segmented"
            value={thinking}
            onValueChange={(next) => {
              const level = THINKING_LEVELS.find((entry) => entry.value === next)
              if (level) void setThinkingLevel(level.value)
            }}
            aria-labelledby="gemini-thinking-label"
            aria-describedby="gemini-thinking-description"
          >
            {THINKING_LEVELS.map((level) => (
              <ToggleGroupItem key={level.value} id={`gemini-thinking-${level.value}`} value={level.value}>
                {level.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </SettingRow>
      )}
    </SettingsGroup>
  )
}
