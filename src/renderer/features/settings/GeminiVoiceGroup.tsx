// Settings > Voice > Gemini cloud voice: privacy notice, key, a Local | Gemini choice per mode, the Live thinking level and the Live voice.
import { Fragment, useEffect } from 'react'
import { ExternalLink } from '@/components/ExternalLink'
import { InlineStatus } from '@/components/InlineStatus'
import { OptionSelect } from '@/components/OptionSelect'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useSettingsStore } from '@/state'
import { useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { useVoiceStore } from '@/state/voice-store'
import { GeminiKeyRow } from './GeminiKeyRow'
import { GeminiModeRow } from './GeminiModeRow'
import { DEFAULT_LIVE_VOICE, liveVoiceOptions } from './geminiLiveVoices'
import { GEMINI_DATA_LINK_LABEL, GEMINI_TERMS_URL, geminiErrorText, geminiModesInUse, geminiNoticeText, THINKING_LEVELS, VOICE_MODES } from './gemini-voice-text'

function GeminiThinkingRow({ enabled }: { enabled: boolean }) {
  const thinking = useSettingsStore((state) => state.settings.voiceLiveThinkingLevel ?? 'minimal')
  const error = useVoiceGeminiStore((state) => state.settingsErrors.thinking)
  const setThinkingLevel = useVoiceGeminiStore((state) => state.setThinkingLevel)
  return (
    <SettingRow
      id="gemini-thinking"
      label="Live thinking level"
      labelAsText
      layout="stacked"
      disabled={!enabled}
      description="How much Gemini reasons before it answers in Live conversation. Lower is faster."
      note={
        <>
          {!enabled && (
            <InlineStatus id="gemini-thinking-note" tone="info" density="compact" className="px-0">
              Available when Live conversation uses Gemini
            </InlineStatus>
          )}
          {error && (
            <InlineStatus tone="error" density="compact" className="px-0">
              {geminiErrorText(error)}
            </InlineStatus>
          )}
        </>
      }
    >
      <ToggleGroup
        type="single"
        variant="segmented"
        value={thinking}
        disabled={!enabled}
        onValueChange={(next) => {
          const level = THINKING_LEVELS.find((entry) => entry.value === next)
          if (level) void setThinkingLevel(level.value)
        }}
        aria-labelledby="gemini-thinking-label"
        aria-describedby={enabled ? 'gemini-thinking-description' : 'gemini-thinking-description gemini-thinking-note'}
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

function GeminiLiveVoiceRow({ enabled }: { enabled: boolean }) {
  const saved = useSettingsStore((state) => state.settings.voiceLiveVoice)
  const saveError = useVoiceGeminiStore((state) => state.settingsErrors.liveVoice)
  const setLiveVoice = useVoiceGeminiStore((state) => state.setLiveVoice)
  const liveError = useVoiceStore((state) => state.liveError)
  const clearLiveError = useVoiceStore((state) => state.clearLiveError)
  const rejection = liveError?.code === 'gemini_voice_rejected' ? liveError.message : undefined
  const errorText = saveError ? geminiErrorText(saveError) : rejection
  const voice = saved ?? DEFAULT_LIVE_VOICE
  return (
    <SettingRow
      id="gemini-live-voice"
      label="Live voice"
      labelAsText
      layout="stacked"
      disabled={!enabled}
      description="The Gemini voice the Personal Agent speaks with in Live conversation."
      note={
        <>
          {!enabled && (
            <InlineStatus id="gemini-live-voice-note" tone="info" density="compact" className="px-0">
              Available when Live conversation uses Gemini
            </InlineStatus>
          )}
          {errorText && (
            <InlineStatus tone="error" density="compact" className="px-0">
              {errorText}
            </InlineStatus>
          )}
        </>
      }
    >
      <OptionSelect
        label="Live voice"
        anyLabel={`${DEFAULT_LIVE_VOICE} (default)`}
        value={voice === DEFAULT_LIVE_VOICE ? null : voice}
        options={liveVoiceOptions(saved)}
        onChange={(next) => {
          // A new choice answers a "voice rejected" refusal, so the stale message goes.
          clearLiveError()
          void setLiveVoice(next ?? DEFAULT_LIVE_VOICE)
        }}
        disabled={!enabled}
        describedBy={enabled ? 'gemini-live-voice-description' : 'gemini-live-voice-description gemini-live-voice-note'}
      />
    </SettingRow>
  )
}

export function GeminiVoiceGroup() {
  const keySet = useVoiceGeminiStore((state) => state.keySet)
  const keyEpoch = useVoiceGeminiStore((state) => state.keyEpoch)
  const settings = useSettingsStore((state) => state.settings)
  const refreshKeyStatus = useVoiceGeminiStore((state) => state.refreshKeyStatus)
  const loadModels = useVoiceGeminiStore((state) => state.loadModels)
  const active = geminiModesInUse(settings, keySet === true)
  const liveGemini = active.some(({ mode }) => mode === 'live')

  useEffect(() => {
    void refreshKeyStatus()
  }, [refreshKeyStatus])
  // A key saved or replaced changes what Google lists, so the lists reload on every key change, not only the first.
  useEffect(() => {
    if (keySet === true) for (const { mode } of VOICE_MODES) void loadModels(mode)
  }, [keySet, keyEpoch, loadModels])

  return (
    <SettingsGroup title="Gemini cloud voice">
      {active.length > 0 && (
        <InlineStatus tone="notice" density="compact" className="px-0 py-2 text-sm text-foreground" data-testid="gemini-privacy-notice">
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
          {descriptor.mode === 'live' && (
            <>
              <GeminiThinkingRow enabled={liveGemini} />
              <GeminiLiveVoiceRow enabled={liveGemini} />
            </>
          )}
        </Fragment>
      ))}
    </SettingsGroup>
  )
}
