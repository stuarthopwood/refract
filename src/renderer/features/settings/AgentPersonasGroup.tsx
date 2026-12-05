// Personas give each agent a display name and title (FR-740); the tone picks the style of names given from then on (FR-742).
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { useSettingsStore } from '@/state'
import { AGENT_PERSONA_TONES, type AgentPersonaTone } from '../../../shared/agentPersonas'
import { RadioSettingRow } from './advanced/RadioSettingRow'

const TONE_OPTIONS = AGENT_PERSONA_TONES.map((tone) => ({ value: tone, label: `${tone[0]?.toUpperCase() ?? ''}${tone.slice(1)}` }))
const TONE_ID = 'agent-persona-tone'
const TONE_OFF_NOTE_ID = 'agent-persona-tone-off-note'

export function AgentPersonasGroup() {
  const enabled = useSettingsStore((state) => state.settings.agentPersonas !== false)
  const tone = useSettingsStore((state) => state.settings.agentPersonaTone ?? 'normal')
  const setAgentPersonas = useSettingsStore((state) => state.setAgentPersonas)
  const setAgentPersonaTone = useSettingsStore((state) => state.setAgentPersonaTone)
  return (
    <SettingsGroup title="Agent personas">
      <SettingSwitchRow
        id="agent-personas-toggle"
        label="Agent personas"
        description="Gives each agent a person's name and a title, such as Priya Shah, Test lead. Hover a name to see the name OMP knows it by. Off shows the names OMP gave."
        checked={enabled}
        onCheckedChange={(checked) => void setAgentPersonas(checked)}
      />
      <RadioSettingRow
        id={TONE_ID}
        label="Tone"
        description="The style of names given to agents from now on. Agents already named keep their names."
        options={TONE_OPTIONS}
        value={tone}
        disabled={!enabled}
        describedBy={enabled ? undefined : `${TONE_ID}-description ${TONE_OFF_NOTE_ID}`}
        note={enabled ? undefined : <span id={TONE_OFF_NOTE_ID} className="text-xs text-muted-foreground">Turn on Agent personas to choose a tone.</span>}
        onChange={(value) => void setAgentPersonaTone(value as AgentPersonaTone)}
      />
    </SettingsGroup>
  )
}
