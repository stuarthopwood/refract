// Changes only what a Director may create from then on; Managers already running are untouched.
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { useSettingsStore } from '@/state'

export function UseManagersGroup() {
  const useManagers = useSettingsStore((state) => state.settings.useManagers !== false)
  const setUseManagers = useSettingsStore((state) => state.setUseManagers)
  return (
    <SettingsGroup title="Managers">
      <SettingSwitchRow
        id="use-managers-toggle"
        label="Use Managers"
        description="Lets the Director start Manager Sessions for separate lanes. Managers already running are not affected."
        checked={useManagers}
        onCheckedChange={(checked) => void setUseManagers(checked)}
      />
    </SettingsGroup>
  )
}
