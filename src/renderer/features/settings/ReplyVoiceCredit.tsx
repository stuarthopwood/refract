import { ExternalLink } from '@/components/ExternalLink'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { CC_BY_4_URL } from './VoiceModelPanel'

const CREDIT_NAME = 'PocketTTS by Kyutai'
const LICENCE_NAME = 'CC BY 4.0'
const VOICE_NAME = 'Default voice: Alba MacKenna (casual) from Kyutai TTS voices'

export const REPLY_VOICE_CREDIT = `${CREDIT_NAME}, ${LICENCE_NAME}`
export const DEFAULT_VOICE_CREDIT = `${VOICE_NAME}, ${LICENCE_NAME}`
export const REPLY_VOICE_CONVERSION_NOTE = 'The weights were converted to ONNX by sherpa-onnx.'
export const CHARACTER_ART_CREDIT = 'Character art by Stuart Hopwood'

/** The attribution CC BY 4.0 asks for, shown beside the setting that downloads and uses the model. */
export function ReplyVoiceCredit() {
  return (
    <SettingsGroup title="About">
      <SettingRow
        id="voice-tts-credit"
        label="Reply voice credit"
        labelAsText
        description={
          <>
            {CREDIT_NAME},{' '}
            <ExternalLink href={CC_BY_4_URL} className="underline">
              {LICENCE_NAME}
            </ExternalLink>
            . {REPLY_VOICE_CONVERSION_NOTE} {VOICE_NAME},{' '}
            <ExternalLink href={CC_BY_4_URL} className="underline">
              {LICENCE_NAME}
            </ExternalLink>
            .
          </>
        }
      />
      <SettingRow id="character-art-credit" label="Character art credit" labelAsText description={CHARACTER_ART_CREDIT} />
    </SettingsGroup>
  )
}
