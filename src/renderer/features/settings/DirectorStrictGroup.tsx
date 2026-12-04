// #2672 (FR-685): Strict shrinks the Director's tool list to what Staff report; it takes effect at the next Director launch.
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { useSettingsStore } from '@/state'

export function DirectorStrictGroup() {
  const directorStrict = useSettingsStore((state) => state.settings.directorStrict === true)
  const setDirectorStrict = useSettingsStore((state) => state.setDirectorStrict)
  return (
    <SettingsGroup title="Director mode">
      <SettingSwitchRow
        id="director-strict-toggle"
        label="Strict Director"
        description="The Director also loses the read tools and sees only what Staff report back. Applies from the next Director launch."
        checked={directorStrict}
        onCheckedChange={(checked) => void setDirectorStrict(checked)}
      />
    </SettingsGroup>
  )
}
