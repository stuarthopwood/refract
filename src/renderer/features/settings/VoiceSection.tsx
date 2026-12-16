// Settings > Voice (#2500, FR-001, FR-009): the toggle stays off until the model verifies.
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { ExternalLink } from '@/components/ExternalLink'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { useSettingsStore } from '@/state'
import { useVoiceStore } from '@/state/voice-store'
import { ChordField } from './ChordField'
import { GeminiVoiceGroup } from './GeminiVoiceGroup'
import { CC_BY_4_URL, VoiceModelPanel } from './VoiceModelPanel'

export const VOICE_CREDIT = 'Fluid Speech Pro by FluidVoice. Built on NVIDIA Parakeet TDT 0.6B v3 and Moondream Parakeet Ultra.'

export function VoiceSection() {
  const available = useVoiceStore((state) => state.available)
  const ready = useVoiceStore((state) => state.status?.model === 'ready')
  const enabled = useSettingsStore((state) => state.settings.voiceInputEnabled === true) && ready
  const sendOnRelease = useSettingsStore((state) => state.settings.voiceSendOnRelease === true)
  const setEnabled = useSettingsStore((state) => state.setVoiceInputEnabled)
  const setSendOnRelease = useSettingsStore((state) => state.setVoiceSendOnRelease)

  return (
    <SettingsPage title="Voice" intro="Dictate into a Session composer by holding a key. Speech is turned into text on this computer unless you choose Gemini for a mode below.">
      <SettingsGroup title="Dictation">
        <SettingSwitchRow
          id="voice-input"
          label="Voice input"
          description="Show the microphone button in Session composers and listen for the push-to-talk key."
          note={ready ? undefined : available ? 'Download the speech model below to turn this on.' : 'Voice input is not available in this build of Refract.'}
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
