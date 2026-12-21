// Settings > Voice > Gemini cloud voice: the one voice picker every Gemini mode shares, the Live fallback a custom voice needs, and the custom voices.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { ExternalLink } from '@/components/ExternalLink'
import { InlineStatus } from '@/components/InlineStatus'
import { OptionSelect } from '@/components/OptionSelect'
import { RetryButton } from '@/components/RetryButton'
import { SettingRow } from '@/components/settings/SettingRow'
import { useSettingsStore } from '@/state'
import { effectiveProvider, useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { useVoiceStore } from '@/state/voice-store'
import { AUDITION_REPLY_PREFIX, type CustomVoice } from '../../../shared/gemini-voice'
import type { IpcError } from '../../../shared/ipc'
import { AuditionButton } from './AuditionButton'
import { CustomVoiceForm } from './CustomVoiceForm'
import { CustomVoiceList } from './CustomVoiceList'
import { DEFAULT_VOICE, fallbackOptions, mainVoiceOptions, voiceName, type VoiceOption } from './voiceOptions'
import { GEMINI_QUOTA_TIERS_URL, GEMINI_VOICE_GUIDE_URL, failureDetailLine, geminiErrorText, geminiFailureText } from './gemini-voice-text'

const AUDITION_ERROR_ID = 'gemini-voice-audition-error'
const NO_KEY_NOTE_ID = 'gemini-voice-no-key-note'
const LOCAL_NOTE_ID = 'gemini-voice-local-note'
const FALLBACK_NOTE_ID = 'gemini-live-fallback-note'
const FALLBACK_CUSTOM_NOTE_ID = 'gemini-live-fallback-custom-note'
const INVALID_VOICE_NOTE = 'The saved voice is invalid. Choose a voice.'
const INVALID_VOICE_NOTE_ID = 'gemini-voice-invalid-note'
const LOCAL_NOTE = 'Custom voices and the sample are available when Spoken replies uses Gemini.'
const TIER_NOTE =
  'Replicated voices need a paid Gemini API tier (Tier 1 or higher for Spoken replies) and a recorded consent statement from the voice\u2019s owner. Live conversation cannot use them and speaks the fallback voice instead.'

/** The setter refusals carry the host's own sentence; the shared "rejected" copy blames Paid Tier 3, which is a Live failure, not a refused save. */
function setterErrorText(error: IpcError): string {
  return error.code === 'gemini_voice_rejected' ? error.message : geminiErrorText(error)
}

function liveFallbackText(name: string): string {
  return `Live uses ${name}; custom voices don't work in Live`
}

function optionIds(options: VoiceOption[]): string[] {
  return options.map((option) => option.id)
}

function VoiceListNote({ handoffTo }: { handoffTo: RefObject<HTMLElement | null> }) {
  const keySet = useVoiceGeminiStore((state) => state.keySet)
  const loadState = useVoiceGeminiStore((state) => state.loadState)
  const voicesError = useVoiceGeminiStore((state) => state.voicesError)
  const reloadVoices = useVoiceGeminiStore((state) => state.reloadVoices)
  if (loadState === 'ready' && keySet !== false) return null
  const noKey = keySet === false || loadState === 'no-key'
  return (
    <div className="flex flex-wrap items-center gap-2">
      {noKey ? (
        <InlineStatus id={NO_KEY_NOTE_ID} density="compact" className="px-0">
          Add a Gemini key to list voices
        </InlineStatus>
      ) : loadState === 'loading' ? (
        <InlineStatus tone="loading" density="compact" className="px-0">
          Loading voices...
        </InlineStatus>
      ) : (
        voicesError && (
          <InlineStatus tone="error" density="compact" className="px-0 [overflow-wrap:anywhere]">
            {geminiFailureText(voicesError)}
          </InlineStatus>
        )
      )}
      <RetryButton busy={loadState === 'loading'} onRetry={() => void reloadVoices()} handoffTo={handoffTo} />
    </div>
  )
}

interface PickerProps {
  options: VoiceOption[]
  selected: string
  /** The reason a sample cannot play, as the id of its note. */
  auditionReason: string | undefined
  /** The ids of the text that describes the picker. */
  describedBy: string
  /** Called when the user picks a voice, so a stale removal announcement does not outlive the choice. */
  onChosen(): void
}

function VoicePickerRow({ options, selected, auditionReason, describedBy, onChosen }: PickerProps) {
  const saveError = useVoiceGeminiStore((state) => state.settingsErrors.liveVoice)
  const checkError = useVoiceGeminiStore((state) => state.settingsErrors.customVoicesCheck)
  const auditionError = useVoiceGeminiStore((state) => state.auditionError)
  const setLiveVoice = useVoiceGeminiStore((state) => state.setLiveVoice)
  const liveError = useVoiceStore((state) => state.liveError)
  const clearLiveError = useVoiceStore((state) => state.clearLiveError)
  // A spoken reply already playing is not this picker's to stop; only the sample it started is in the old voice.
  const sampling = useVoiceStore((state) => state.speaking?.replyId.startsWith(AUDITION_REPLY_PREFIX) === true)
  const stopSpeaking = useVoiceStore((state) => state.stopSpeaking)
  const handoff = useRef<HTMLDivElement>(null)
  const current = options.find((option) => option.id === selected)
  const invalid = current?.invalid === true
  const cancelAudition = useVoiceGeminiStore((state) => state.cancelAudition)
  const cancelledSampleId = useVoiceGeminiStore((state) => state.cancelledAuditionId)
  const speakingId = useVoiceStore((state) => state.speaking?.replyId ?? null)

  // Only the cancelled sample is stopped: an ordinary reply that starts in the same window has another reply id.
  useEffect(() => {
    if (cancelledSampleId !== null && speakingId === cancelledSampleId) void stopSpeaking()
  }, [cancelledSampleId, speakingId, stopSpeaking])
  const rejection = liveError?.code === 'gemini_voice_rejected' ? liveError.message : undefined
  const errors = [
    { source: 'save', text: saveError ? setterErrorText(saveError) : rejection },
    { source: 'audition', text: auditionError ? geminiFailureText(auditionError) : undefined },
    { source: 'check', text: checkError ? geminiFailureText(checkError) : undefined }
  ].filter((entry): entry is { source: string; text: string } => entry.text !== undefined)

  return (
    <SettingRow
      id="gemini-voice"
      label="Voice"
      labelAsText
      description="Applies to the next conversation."
      note={
        <div ref={handoff} tabIndex={-1} className="flex flex-col items-start gap-1 outline-none">
          <VoiceListNote handoffTo={handoff} />
          {current?.available === false && (
            <InlineStatus id={invalid ? INVALID_VOICE_NOTE_ID : undefined} tone="notice" density="compact" className="px-0">
              {invalid ? INVALID_VOICE_NOTE : `${current.name} is not available. It stays selected until you pick another voice.`}
            </InlineStatus>
          )}
          {errors.map(({ source, text }) => (
            <InlineStatus key={`${source}-${text}`} id={source === 'audition' ? AUDITION_ERROR_ID : undefined} tone="error" density="compact" className="px-0 [overflow-wrap:anywhere]">
              {text}
            </InlineStatus>
          ))}
        </div>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <OptionSelect
          label="Gemini voice"
          value={selected}
          options={optionIds(options.filter((option) => option.stock))}
          groups={[{ label: 'Your custom voices', options: optionIds(options.filter((option) => !option.stock)) }]}
          optionLabel={(id) => options.find((option) => option.id === id)?.label ?? id}
          optionDescription={(id) => options.find((option) => option.id === id)?.description}
          describedBy={describedBy}
          onChange={(next) => {
            if (next === null) return
            // A new choice answers a "voice rejected" refusal and the last removal announcement.
            clearLiveError()
            onChosen()
            // A sample still being synthesised has no speech to stop yet: cancel it by id, so its first speech is stopped when it arrives.
            if (sampling) void stopSpeaking()
            else cancelAudition()
            void setLiveVoice(next)
          }}
        />
        <AuditionButton
          voiceId={invalid ? null : selected}
          voiceName={voiceName(options, selected)}
          unavailableReasonId={invalid ? INVALID_VOICE_NOTE_ID : auditionReason}
          errorId={auditionError === null ? undefined : AUDITION_ERROR_ID}
        />
      </div>
    </SettingRow>
  )
}

interface FallbackProps {
  enabled: boolean
  options: VoiceOption[]
  saved: string | undefined
  /** The selected custom voice, named for a screen reader. */
  customName: string
}

function LiveFallbackRow({ enabled, options, saved, customName }: FallbackProps) {
  const saveError = useVoiceGeminiStore((state) => state.settingsErrors.liveFallbackVoice)
  const setLiveFallbackVoice = useVoiceGeminiStore((state) => state.setLiveFallbackVoice)
  const fallbackName = voiceName(options, saved)
  return (
    <SettingRow
      id="gemini-live-fallback"
      label="Live fallback voice"
      labelAsText
      disabled={!enabled}
      description={liveFallbackText(fallbackName)}
      note={
        <>
          <InlineStatus id={FALLBACK_CUSTOM_NOTE_ID} density="compact" className="sr-only">
            {`${customName} does not work in Live; Live uses ${fallbackName} instead.`}
          </InlineStatus>
          {!enabled && (
            <InlineStatus id={FALLBACK_NOTE_ID} tone="info" density="compact" className="px-0">
              Available when Live conversation uses Gemini
            </InlineStatus>
          )}
          {saveError && (
            <InlineStatus tone="error" density="compact" className="px-0">
              {setterErrorText(saveError)}
            </InlineStatus>
          )}
        </>
      }
    >
      <OptionSelect
        label="Live fallback voice"
        value={saved ?? DEFAULT_VOICE}
        options={optionIds(options)}
        optionLabel={(id) => options.find((option) => option.id === id)?.label ?? id}
        optionDescription={(id) => options.find((option) => option.id === id)?.description}
        disabled={!enabled}
        describedBy={`gemini-live-fallback-description ${FALLBACK_CUSTOM_NOTE_ID}${enabled ? '' : ` ${FALLBACK_NOTE_ID}`}`}
        onChange={(next) => {
          if (next !== null) void setLiveFallbackVoice(next)
        }}
      />
    </SettingRow>
  )
}

interface CustomVoicesProps {
  custom: CustomVoice[]
  selected: string
  keySet: boolean | null
  /** The id of the note that says Spoken replies uses Local, or undefined when custom voices are usable. */
  localReason: string | undefined
  onAnnounce(text: string): void
}

function CustomVoicesRow({ custom, selected, keySet, localReason, onAnnounce }: CustomVoicesProps) {
  const removeCustomVoice = useVoiceGeminiStore((state) => state.removeCustomVoice)
  const idRef = useRef<HTMLInputElement>(null)
  // The host resets a removed selected voice to Orus in the same save, so the picker follows the stored settings.
  const onRemove = async (voice: CustomVoice): Promise<boolean> => {
    if (!(await removeCustomVoice(voice.id))) return false
    onAnnounce(selected === voice.id ? `Removed ${voice.displayName}. The voice is now ${DEFAULT_VOICE}.` : `Removed ${voice.displayName}.`)
    return true
  }
  return (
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
      <CustomVoiceList voices={custom} disabled={localReason !== undefined} describedBy={localReason} onRemove={onRemove} focusIdField={() => idRef.current?.focus()} />
    </SettingRow>
  )
}

/** The voice rows of the Gemini group: always shown, since the one voice serves Live, Spoken replies and the sample. */
export function GeminiVoiceSection({ liveGemini }: { liveGemini: boolean }) {
  const settings = useSettingsStore((state) => state.settings)
  const keySet = useVoiceGeminiStore((state) => state.keySet)
  const voices = useVoiceGeminiStore((state) => state.voices)
  const loadVoices = useVoiceGeminiStore((state) => state.loadVoices)
  const [announcement, setAnnouncement] = useState('')
  const savedCustom = settings.voiceGeminiCustomVoices
  const custom = useMemo(() => savedCustom ?? [], [savedCustom])
  const selected = settings.voiceLiveVoice ?? DEFAULT_VOICE
  const options = useMemo(() => mainVoiceOptions(voices, custom, settings.voiceLiveVoice), [voices, custom, settings.voiceLiveVoice])
  const customSelected = options.find((option) => option.id === selected)?.stock === false
  const repliesLocal = effectiveProvider(settings, keySet === true, 'replies') === 'local'
  const localReason = repliesLocal ? LOCAL_NOTE_ID : undefined
  const fallbackSaved = settings.voiceLiveFallbackVoice
  const fallback = useMemo(() => fallbackOptions(voices, fallbackSaved), [voices, fallbackSaved])
  const customName = voiceName(options, selected)
  // A persistent live region: a removal and a custom main voice are both spoken here without moving focus.
  const status = [announcement, customSelected ? `${customName} is selected. ${liveFallbackText(voiceName(fallback, fallbackSaved))}` : ''].filter(Boolean).join(' ')

  // The store reloads the list on a key change; this is the first load.
  useEffect(() => {
    void loadVoices()
  }, [loadVoices])

  return (
    <>
      {repliesLocal && (
        <InlineStatus id={LOCAL_NOTE_ID} density="compact" className="px-0 py-2">
          {LOCAL_NOTE}
        </InlineStatus>
      )}
      <VoicePickerRow
        options={options}
        selected={selected}
        auditionReason={localReason ?? (keySet === false ? NO_KEY_NOTE_ID : undefined)}
        describedBy={customSelected ? `gemini-voice-description ${FALLBACK_CUSTOM_NOTE_ID}` : 'gemini-voice-description'}
        onChosen={() => setAnnouncement('')}
      />
      {customSelected && <LiveFallbackRow enabled={liveGemini} options={fallback} saved={fallbackSaved} customName={customName} />}
      <CustomVoicesRow custom={custom} selected={selected} keySet={keySet} localReason={localReason} onAnnounce={setAnnouncement} />
      <div role="status" className="sr-only">
        {status}
      </div>
    </>
  )
}
