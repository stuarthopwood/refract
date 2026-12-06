<<<<<<< HEAD
// Settings > Personal Agent: the agent's name and messaging switch (#2510), then one switch per place the state
// orb shows (#2061, FR-237). Each writes only its own field and applies at once.
=======
// Settings > Personal Agent (#2061, #2512, FR-237): the corner character switch and one switch per place the
// state orb shows. Each writes only its own field and applies at once.
>>>>>>> 3d9556ff0 (feat(character): avatar bridge, character setting and retire the chat orb (#2512))
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { ORB_SETTING_KEY, orbPlacementEnabled } from '@/features/personal-agent/useAgentOrb'
import { useSettingsStore } from '@/state'
import type { PersonalAgentOrbPlacement } from '../../../shared/model'
import { PersonalAgentNameGroup } from './PersonalAgentNameGroup'
import { ReplyVoiceCredit } from './ReplyVoiceCredit'
import { SpokenRepliesGroup } from './SpokenRepliesGroup'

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
<<<<<<< HEAD
    <SettingsPage title="Personal Agent" intro="Name your Personal Agent, choose whether other Sessions can message it, and where its state orb shows. The orb never appears on a Project Session.">
      <PersonalAgentNameGroup />
=======
    <SettingsPage title="Personal Agent" intro="Choose where the Personal Agent shows. It never appears on a Project Session.">
      <SettingsGroup title="Character">
        <SettingSwitchRow
          id="character-toggle"
          label="Show character"
          description="The animated character in the bottom-right corner of the Personal Agent's chat."
          checked={settings.personalAgentCharacter ?? true}
          onCheckedChange={(checked) => void setPersonalAgentCharacter(checked)}
        />
      </SettingsGroup>
>>>>>>> 3d9556ff0 (feat(character): avatar bridge, character setting and retire the chat orb (#2512))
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
      <ReplyVoiceCredit />
    </SettingsPage>
  )
}
