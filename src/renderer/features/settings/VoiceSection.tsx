// Settings > Voice (#2500, FR-001, FR-009): the toggle follows the dictation provider (Gemini needs a saved key, Local needs the model).
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { ExternalLink } from '@/components/ExternalLink'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { useSettingsStore } from '@/state'
import { useVoiceGeminiStore, voiceReadiness } from '@/state/voice-gemini-store'
import { useVoiceStore } from '@/state/voice-store'
import { ChordField } from './ChordField'
import { GeminiKeyStatusNote } from './GeminiKeyStatusNote'
import { GeminiVoiceGroup } from './GeminiVoiceGroup'
import { CC_BY_4_URL, VoiceModelPanel } from './VoiceModelPanel'

export const VOICE_CREDIT = 'Fluid Speech Pro by FluidVoice. Built on NVIDIA Parakeet TDT 0.6B v3 and Moondream Parakeet Ultra.'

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
  // A saved Gemini choice reads as missing a key until the first status read answers, so say so instead of asking for one;
  // a failed read is shown once, with Retry, unless Local is saved: then the key does not matter and the readiness hint shows.
  const keyNote = available && keySet === null && settings.voiceDictationProvider !== 'local' && (readiness === 'gemini_missing_key' || keyStatusError) ? <GeminiKeyStatusNote handoffId="voice-push-to-talk-key" /> : null
  const note = keyNote ?? (ready ? undefined : !available ? 'Voice input is not available in this build of Refract.' : readiness !== 'gemini_missing_key' ? 'Download the speech model below to turn this on.' : 'Add a Gemini API key below to turn this on.')

  return (
    <SettingsPage title="Voice" intro="Dictate into a Session composer by holding a key. Speech is turned into text on this computer unless you choose Gemini for a mode below.">
      <SettingsGroup title="Dictation">
        <SettingSwitchRow
          id="voice-input"
          label="Voice input"
          description="Show the microphone button in Session composers and listen for the push-to-talk key."
          note={note}
          checked={enabled}
          disabled={!ready}
          onCheckedChange={(checked) => void setEnabled(checked)}
        />
        <SettingRow
          id="voice-push-to-talk-key"
          label="Push-to-talk key"
          description="Focus the field, then press the keys to hold while you speak. Use Ctrl, Alt, Shift or Meta with a key; Escape and Enter are reserved."
        >
          <ChordField id="voice-push-to-talk-key" />
        </SettingRow>
        <SettingSwitchRow
          id="voice-send-on-release"
          label="Send on release"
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
