// Settings > Personal Agent (#2061, #2510, #2512, FR-237): the agent's name and messaging switch, the corner character
// switch, then one switch per place the state orb shows. Each writes only its own field and applies at once.
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { ORB_SETTING_KEY, orbPlacementEnabled } from '@/features/personal-agent/useAgentOrb'
import { useSettingsStore } from '@/state'
import type { PersonalAgentOrbPlacement } from '../../../shared/model'
import { CharacterPicker } from './CharacterPicker'
import { PersonalAgentNameGroup } from './PersonalAgentNameGroup'
import { ReplyVoiceCredit } from './ReplyVoiceCredit'
import { SpokenRepliesGroup } from './SpokenRepliesGroup'
import { VoicePersonaGroup } from './VoicePersonaGroup'

interface OrbToggleDescriptor {
  placement: PersonalAgentOrbPlacement
  label: string
  description: string
}

export const ORB_TOGGLES: OrbToggleDescriptor[] = [
  { placement: 'composer', label: 'Orb above the composer', description: "The Personal Agent's live state, at the start of the status line above the message box." },
  { placement: 'row', label: 'Orb in the Session list', description: "The state orb in place of the status icon on the Personal Agent's row." }
]

export function PersonalAgentSection() {
  const settings = useSettingsStore((state) => state.settings)
  const setPersonalAgentOrb = useSettingsStore((state) => state.setPersonalAgentOrb)
  const setPersonalAgentCharacter = useSettingsStore((state) => state.setPersonalAgentCharacter)
  return (
    <SettingsPage title="Personal Agent" intro="Name your Personal Agent, choose whether other Sessions can message it, and where it shows. It never appears on a Project Session.">
      <PersonalAgentNameGroup />
      <SettingsGroup title="Character">
        <SettingSwitchRow
          id="character-toggle"
          label="Show character"
          description="The animated character in the bottom-right corner of the Personal Agent's chat."
          checked={settings.personalAgentCharacter ?? true}
          onCheckedChange={(checked) => void setPersonalAgentCharacter(checked)}
        />
        <CharacterPicker />
      </SettingsGroup>
      <SettingsGroup title="State orb">
        {ORB_TOGGLES.map((toggle) => (
          <SettingSwitchRow
            key={toggle.placement}
            id={`orb-toggle-${ORB_SETTING_KEY[toggle.placement]}`}
            label={toggle.label}
            description={toggle.description}
            checked={orbPlacementEnabled(settings, toggle.placement)}
            onCheckedChange={(checked) => void setPersonalAgentOrb(toggle.placement, checked)}
          />
        ))}
      </SettingsGroup>
      <SpokenRepliesGroup />
      <VoicePersonaGroup />
      <ReplyVoiceCredit />
    </SettingsPage>
  )
}
