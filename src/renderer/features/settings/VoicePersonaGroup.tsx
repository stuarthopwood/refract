// Settings > Personal Agent > Voice persona: how the Personal Agent sounds over Gemini voice; empty keeps the built-in default.
import { InlineStatus } from '@/components/InlineStatus'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { ValidatedTextField } from '@/components/ValidatedTextField'
import type { Validation } from '@/components/validated-draft'
import { useSettingsStore } from '@/state'
import { useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { geminiErrorText } from './gemini-voice-text'

/** The longest persona the backend accepts, in characters. */
const PERSONA_MAX_LENGTH = 4000

/** The persona to store (trimmed; empty means the built-in default) or the sentence to show. */
export function validatePersonaDraft(draft: string): Validation<string> {
  const value = draft.trim()
  if (value.length > PERSONA_MAX_LENGTH) return { ok: false, message: `Keep the persona to ${PERSONA_MAX_LENGTH} characters or fewer (now ${value.length}).` }
  if (value.includes('\0')) return { ok: false, message: 'The persona cannot contain null characters.' }
  return { ok: true, value }
}

export function VoicePersonaGroup() {
  const persona = useSettingsStore((state) => state.settings.voicePersona ?? '')
  const error = useVoiceGeminiStore((state) => state.settingsErrors.persona)
  const setPersona = useVoiceGeminiStore((state) => state.setPersona)
  return (
    <SettingsGroup title="Voice persona">
      <SettingRow
        id="voice-persona"
        label="Persona"
        labelAsText
        layout="stacked"
        description="Describe how the Personal Agent should sound when it speaks through Gemini. Leave it empty to use the built-in persona."
        note={
          error && (
            <InlineStatus tone="error" density="compact" className="px-0">
              {geminiErrorText(error)}
            </InlineStatus>
          )
        }
      >
        <ValidatedTextField
          id="voice-persona"
          multiline
          ariaLabel="Persona"
          describedBy="voice-persona-description"
          value={persona}
          validate={validatePersonaDraft}
          hint={(draft) => `${draft.trim().length} of ${PERSONA_MAX_LENGTH} characters`}
          onCommit={setPersona}
          className="min-h-24"
        />
      </SettingRow>
    </SettingsGroup>
  )
}
