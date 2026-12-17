// Settings > Personal Agent > Spoken replies > Gemini voice: the reply voice, a sample, and the user's custom (replicated) voices.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink } from '@/components/ExternalLink'
import { InlineStatus } from '@/components/InlineStatus'
import { OptionSelect } from '@/components/OptionSelect'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { useSettingsStore } from '@/state'
import { effectiveProvider, useVoiceGeminiStore } from '@/state/voice-gemini-store'
import type { CustomVoice } from '../../../shared/gemini-voice'
import { AuditionButton } from './AuditionButton'
import { CustomVoiceForm } from './CustomVoiceForm'
import { CustomVoiceList } from './CustomVoiceList'
import { repliesVoiceOptions } from './repliesVoiceOptions'
import { GEMINI_NO_KEY_REASON, GEMINI_QUOTA_TIERS_URL, GEMINI_VOICE_GUIDE_URL, failureDetailLine, geminiFailureText } from './gemini-voice-text'

const AUDITION_ERROR_ID = 'voice-replies-gemini-audition-error'
const LOCAL_NOTE_ID = 'voice-replies-gemini-local-note'
const NO_KEY_NOTE_ID = 'voice-replies-gemini-no-key-note'
const LOCAL_NOTE = 'Available when Spoken replies uses Gemini. Change it under Settings > Voice.'
const TIER_NOTE =
  'Replicated voices need a paid Gemini API tier (Tier 1 or higher for Spoken replies, Tier 3 for Live conversation) and a recorded consent statement from the voice\u2019s owner. Check each voice against Live conversation as well as Spoken replies.'

/** The Gemini voice controls for Spoken replies; always shown, and aria-disabled with a note while replies use Local. */
export function RepliesGeminiVoiceGroup() {
  const settings = useSettingsStore((state) => state.settings)
  const keySet = useVoiceGeminiStore((state) => state.keySet)
  const prebuilt = useVoiceGeminiStore((state) => state.voices)
  const voicesError = useVoiceGeminiStore((state) => state.voicesError)
  const auditionError = useVoiceGeminiStore((state) => state.auditionError)
  const settingsErrors = useVoiceGeminiStore((state) => state.settingsErrors)
  const loadVoices = useVoiceGeminiStore((state) => state.loadVoices)
  const removeCustomVoice = useVoiceGeminiStore((state) => state.removeCustomVoice)
  const setRepliesVoice = useVoiceGeminiStore((state) => state.setRepliesVoice)
  const [announcement, setAnnouncement] = useState('')
  const idRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (keySet) void loadVoices()
  }, [keySet, loadVoices])

  const savedCustom = settings.voiceGeminiCustomVoices
  const custom = useMemo(() => savedCustom ?? [], [savedCustom])
  const selected = settings.voiceRepliesGeminiVoice ?? undefined
  const local = effectiveProvider(settings, keySet === true, 'replies') === 'local'
  const view = useMemo(() => repliesVoiceOptions(prebuilt, custom, selected), [prebuilt, custom, selected])
  const auditionReason = local ? LOCAL_NOTE_ID : keySet === false ? NO_KEY_NOTE_ID : undefined
  const localReason = local ? LOCAL_NOTE_ID : undefined

  const onRemove = async (voice: CustomVoice): Promise<boolean> => {
    if (!(await removeCustomVoice(voice.id))) return false
    const wasSelected = useSettingsStore.getState().settings.voiceRepliesGeminiVoice === voice.id
    if (wasSelected) await setRepliesVoice(null)
    setAnnouncement(wasSelected ? `Removed ${voice.displayName}. Spoken replies now use the default voice.` : `Removed ${voice.displayName}.`)
    return true
  }

  const errors = [
    { source: 'voices', error: voicesError },
    { source: 'voice', error: settingsErrors.repliesVoice },
    { source: 'audition', error: auditionError },
    { source: 'check', error: settingsErrors.customVoicesCheck }
  ].flatMap(({ source, error }) => (error == null ? [] : [{ source, error, detail: failureDetailLine(error) }]))
  const auditionShown = auditionError != null

  return (
    <SettingsGroup title="Gemini voice">
      {local && (
        <InlineStatus id={LOCAL_NOTE_ID} density="compact" className="px-0 py-2">
          {LOCAL_NOTE}
        </InlineStatus>
      )}
      <SettingRow
        id="voice-replies-gemini-voice"
        label="Voice"
        controlId="voice-replies-gemini-voice-select"
        labelAsText
        note={
          (!local && keySet === false) || errors.length > 0 ? (
            <div className="flex flex-col items-start gap-1">
              {!local && keySet === false && (
                <InlineStatus id={NO_KEY_NOTE_ID} density="compact" className="px-0">
                  {GEMINI_NO_KEY_REASON}
                </InlineStatus>
              )}
              {errors.map(({ source, error, detail }) => (
                <InlineStatus
                  key={`${source}-${error.code}-${error.message}-${detail ?? ''}`}
                  id={source === 'audition' ? AUDITION_ERROR_ID : undefined}
                  tone="error"
                  density="compact"
                  className="px-0 [overflow-wrap:anywhere]"
                >
                  {geminiFailureText(error)}
                </InlineStatus>
              ))}
            </div>
          ) : undefined
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <OptionSelect
            label="Spoken replies Gemini voice"
            anyLabel="Default voice"
            value={selected ?? null}
            options={view.options}
            groups={view.groups}
            optionLabel={view.label}
            optionDescription={view.description}
            ariaDisabled={local}
            describedBy={localReason}
            onChange={(next) => void setRepliesVoice(next)}
          />
          <AuditionButton voiceId={selected ?? null} voiceName={view.nameFor(selected)} unavailableReasonId={auditionReason} errorId={auditionShown ? AUDITION_ERROR_ID : undefined} />
        </div>
      </SettingRow>
      <SettingRow
        id="voice-custom"
        label="Add a custom voice"
        layout="stacked"
        controlId="voice-custom-id"
        description={
          <>
            {TIER_NOTE}{' '}
            <ExternalLink href={GEMINI_VOICE_GUIDE_URL} className="underline">
              Voice replication guide
            </ExternalLink>{' '}
            <ExternalLink href={GEMINI_QUOTA_TIERS_URL} className="underline">
              Quota tiers
            </ExternalLink>
          </>
        }
      >
        <CustomVoiceForm voices={custom} keySet={keySet} describedBy="voice-custom-description" unavailableReasonId={localReason} idRef={idRef} />
        <CustomVoiceList voices={custom} disabled={local} describedBy={localReason} onRemove={onRemove} focusIdField={() => idRef.current?.focus()} />
      </SettingRow>
      <div role="status" className="sr-only">
        {announcement}
      </div>
    </SettingsGroup>
  )
}
