// Settings > Voice > Gemini cloud voice (#2931): privacy notice, key, a Local | Gemini choice per mode, and the Live thinking level.
import { Fragment, useEffect } from 'react'
import { ExternalLink } from '@/components/ExternalLink'
import { InlineStatus } from '@/components/InlineStatus'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useSettingsStore } from '@/state'
import { useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { GeminiKeyRow } from './GeminiKeyRow'
import { GeminiModeRow } from './GeminiModeRow'
import { GEMINI_DATA_LINK_LABEL, GEMINI_TERMS_URL, geminiModesInUse, geminiNoticeText, THINKING_LEVELS, VOICE_MODES } from './gemini-voice-text'

function GeminiThinkingRow() {
  const thinking = useSettingsStore((state) => state.settings.voiceLiveThinkingLevel ?? 'minimal')
  const setThinkingLevel = useVoiceGeminiStore((state) => state.setThinkingLevel)
  return (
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
  )
}

export function GeminiVoiceGroup() {
  const keySet = useVoiceGeminiStore((state) => state.keySet)
  const settings = useSettingsStore((state) => state.settings)
  const refreshKeyStatus = useVoiceGeminiStore((state) => state.refreshKeyStatus)
  const loadModels = useVoiceGeminiStore((state) => state.loadModels)
  const active = geminiModesInUse(settings, keySet === true)
  const liveGemini = active.some(({ mode }) => mode === 'live')

  useEffect(() => {
    void refreshKeyStatus()
  }, [refreshKeyStatus])
  useEffect(() => {
    if (keySet === true) for (const { mode } of VOICE_MODES) void loadModels(mode)
  }, [keySet, loadModels])

  return (
    <SettingsGroup title="Gemini cloud voice">
      {active.length > 0 && (
        <InlineStatus tone="notice" density="compact" className="px-0 py-3" data-testid="gemini-privacy-notice">
          {geminiNoticeText(active)}{' '}
          <ExternalLink href={GEMINI_TERMS_URL} className="underline">
            {GEMINI_DATA_LINK_LABEL}
          </ExternalLink>
        </InlineStatus>
      )}
      <GeminiKeyRow />
      {VOICE_MODES.map((descriptor) => (
        <Fragment key={descriptor.mode}>
          <GeminiModeRow descriptor={descriptor} />
          {descriptor.mode === 'live' && liveGemini && <GeminiThinkingRow />}
        </Fragment>
      ))}
    </SettingsGroup>
  )
}
