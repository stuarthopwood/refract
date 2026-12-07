// Settings > Personal Agent > Name and messages: the Name field renames the Personal Agent's Session through the
// same `sessions.rename` the sidebar uses, so both follow each other; the switch gates inbound messages from Projects.
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { ValidatedTextField } from '@/components/ValidatedTextField'
import type { Validation } from '@/components/validated-draft'
import { messageableSwitchLabel } from '@/features/personal-agent/personal-agent-wording'
import { usePersonalAgentName } from '@/features/personal-agent/usePersonalAgentName'
import { useSessionsStore, useSettingsStore } from '@/state'
import { personalAgentNameErrorText, validatePersonalAgentName } from '../../../shared/personal-agent-name'

const NAME_FIELD_ID = 'personal-agent-name'
const NOTE_ID = `${NAME_FIELD_ID}-note`
const MESSAGEABLE_ID = 'personal-agent-messageable'

/** The Name field's validation: the trimmed name to store, or the sentence to show. */
export function validateNameDraft(draft: string): Validation<string> {
  const result = validatePersonalAgentName(draft)
  return result.ok ? { ok: true, value: result.name } : { ok: false, message: personalAgentNameErrorText(result.error) }
}

export function PersonalAgentNameGroup() {
  const name = usePersonalAgentName()
  const sessionId = useSessionsStore((state) => state.sessions.find((session) => session.kind === 'personal')?.id ?? null)
  const rename = useSessionsStore((state) => state.rename)
  const messageable = useSettingsStore((state) => state.settings.personalAgentMessageable !== false)
  const setMessageable = useSettingsStore((state) => state.setPersonalAgentMessageable)

  return (
    <SettingsGroup title="Name and messages">
      <SettingRow
        id={NAME_FIELD_ID}
        label="Name"
        description="What the Personal Agent is called in the Session list, the message box, notices and its own rules. Renaming it in the Session list does the same."
        note={
          sessionId === null ? (
            <span id={NOTE_ID} className="text-xs text-muted-foreground">
              You can rename it once it has started.
            </span>
          ) : undefined
        }
      >
        <ValidatedTextField
          id={NAME_FIELD_ID}
          value={name}
          validate={validateNameDraft}
          ariaLabel="Name"
          describedBy={sessionId === null ? `${NAME_FIELD_ID}-description ${NOTE_ID}` : `${NAME_FIELD_ID}-description`}
          disabled={sessionId === null}
          className="w-56"
          onCommit={(next) => (sessionId === null ? Promise.resolve(false) : rename(sessionId, next))}
        />
      </SettingRow>
      <SettingSwitchRow
        id={MESSAGEABLE_ID}
        label={messageableSwitchLabel(name)}
        description="Project Sessions can see it in their Session list and send it messages. It can always reply. A running Personal Agent hears of a change the next time it starts."
        checked={messageable}
        onCheckedChange={(checked) => void setMessageable(checked)}
      />
    </SettingsGroup>
  )
}
