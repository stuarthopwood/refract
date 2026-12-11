// The working mode a root Session you start begins in; Away is never offered because Refract never persists it.
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { useSettingsStore } from '@/state'
import { FALLBACK_DEFAULT_WORKING_MODE, WORKING_MODES, type DefaultWorkingMode } from '../../../shared/workingMode'
import { RadioSettingRow } from './advanced/RadioSettingRow'

const DEFAULT_MODE_OPTIONS = WORKING_MODES.filter((mode): mode is DefaultWorkingMode => mode !== 'away').map((mode) => ({
  value: mode,
  label: `${mode[0]?.toUpperCase() ?? ''}${mode.slice(1)}`
}))

export function DefaultWorkingModeGroup() {
  const mode = useSettingsStore((state) => state.settings.defaultWorkingMode ?? FALLBACK_DEFAULT_WORKING_MODE)
  const setDefaultWorkingMode = useSettingsStore((state) => state.setDefaultWorkingMode)
  return (
    <SettingsGroup title="New Sessions">
      <RadioSettingRow
        id="default-working-mode"
        label="Default mode for new Sessions"
        description="Applies to Sessions you start from now on; Managers, child Sessions and the Personal Agent start Interactive."
        options={DEFAULT_MODE_OPTIONS}
        value={mode}
        onChange={(value) => void setDefaultWorkingMode(value as DefaultWorkingMode)}
      />
    </SettingsGroup>
  )
}
