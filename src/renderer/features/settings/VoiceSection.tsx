// Settings > Voice (#2500, FR-001, FR-009; #3023, FR-980): the toggle follows the dictation provider (Gemini needs a saved key, Local needs the model).
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { ExternalLink } from '@/components/ExternalLink'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useSettingsStore } from '@/state'
import { resolveRecordingStyle } from '@/state/settings-store'
import { useVoiceGeminiStore, voiceReadiness } from '@/state/voice-gemini-store'
import { useVoiceStore } from '@/state/voice-store'
import { ChordField } from './ChordField'
import { GeminiKeyStatusNote } from './GeminiKeyStatusNote'
import { GeminiVoiceGroup } from './GeminiVoiceGroup'
import { CC_BY_4_URL, VoiceModelPanel } from './VoiceModelPanel'

export const VOICE_CREDIT = 'Fluid Speech Pro by FluidVoice. Built on NVIDIA Parakeet TDT 0.6B v3 and Moondream Parakeet Ultra.'

const RECORDING_STYLES = [
  { value: 'click', label: 'Click to start and stop' },
  { value: 'hold', label: 'Hold to talk' }
] as const

const KEY_DESCRIPTIONS = {
  click: 'Focus the field, then press the keys to use. Press once to start and again to stop. Use Ctrl, Alt, Shift or Meta with a key; Escape and Enter are reserved.',
  hold: 'Focus the field, then press the keys to use. Hold while you speak. Use Ctrl, Alt, Shift or Meta with a key; Escape and Enter are reserved.'
} as const

export function VoiceSection() {
  const available = useVoiceStore((state) => state.available)
  const modelReady = useVoiceStore((state) => state.status?.model === 'ready')
  const keySet = useVoiceGeminiStore((state) => state.keySet)
  const keyStatusError = useVoiceGeminiStore((state) => state.keyStatusError)
  const settings = useSettingsStore((state) => state.settings)
  const readiness = voiceReadiness(settings, keySet, 'dictation', modelReady)
  const ready = available && readiness === 'ready'
  const enabled = settings.voiceInputEnabled === true && ready
  const setEnabled = useSettingsStore((state) => state.setVoiceInputEnabled)
  const sendOnRelease = settings.voiceSendOnRelease === true
  const setSendOnRelease = useSettingsStore((state) => state.setVoiceSendOnRelease)
  const recordingStyle = resolveRecordingStyle(settings)
  const setRecordingStyle = useSettingsStore((state) => state.setVoiceRecordingStyle)
  // A saved Gemini choice reads as missing a key until the first status read answers, so say so instead of asking for one;
  // a failed read is shown once, with Retry, unless Local is saved: then the key does not matter and the readiness hint shows.
  const keyNote = available && keySet === null && settings.voiceDictationProvider !== 'local' && (readiness === 'gemini_missing_key' || keyStatusError) ? <GeminiKeyStatusNote handoffId="voice-push-to-talk-key" /> : null
  const note = keyNote ?? (ready ? undefined : !available ? 'Voice input is not available in this build of Refract.' : readiness !== 'gemini_missing_key' ? 'Download the speech model below to turn this on.' : 'Add a Gemini API key below to turn this on.')

  return (
    <SettingsPage title="Voice" intro="Dictate into a Session composer with the microphone button or a key. Speech is turned into text on this computer unless you choose Gemini for a mode below.">
      <SettingsGroup title="Dictation">
        <SettingSwitchRow
          id="voice-input"
          label="Voice input"
          description="Show the microphone button in Session composers and listen for the dictation key."
          note={note}
          checked={enabled}
          disabled={!ready}
          onCheckedChange={(checked) => void setEnabled(checked)}
        />
        <SettingRow
          id="voice-recording-style"
          label="Recording style"
          labelAsText
          layout="stacked"
          description="Click starts and stops a recording; Hold records only while you hold the button or key. A change applies from your next recording."
        >
          <ToggleGroup
            type="single"
            variant="segmented"
            value={recordingStyle}
            onValueChange={(value) => {
              // Radix reports '' when the selected segment is clicked again.
              const next = RECORDING_STYLES.find((option) => option.value === value)
              if (next) void setRecordingStyle(next.value)
            }}
            aria-labelledby="voice-recording-style-label"
            aria-describedby="voice-recording-style-description"
          >
            {RECORDING_STYLES.map((option) => (
              <ToggleGroupItem key={option.value} id={`voice-recording-style-${option.value}`} value={option.value}>
                {option.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </SettingRow>
        <SettingRow id="voice-push-to-talk-key" label="Push-to-talk key" description={KEY_DESCRIPTIONS[recordingStyle]}>
          <ChordField id="voice-push-to-talk-key" />
        </SettingRow>
        <SettingSwitchRow
          id="voice-send-on-release"
          label="Send when recording stops"
          description="Send the message as soon as the transcript is inserted. Off, you review the text and press Enter."
          checked={sendOnRelease}
          onCheckedChange={(checked) => void setSendOnRelease(checked)}
        />
      </SettingsGroup>
      <VoiceModelPanel />
      <GeminiVoiceGroup />
      <SettingsGroup title="About">
        <SettingRow
          id="voice-credit"
          label="Speech model credit"
          labelAsText
          description={
            <>
              {VOICE_CREDIT}{' '}
              <ExternalLink href={CC_BY_4_URL} className="underline">
                CC BY 4.0
              </ExternalLink>
            </>
          }
        />
      </SettingsGroup>
    </SettingsPage>
  )
}
