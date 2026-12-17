// The working mode a root Session you start begins in; Away is never offered because Refract never persists it.
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useSettingsStore } from '@/state'
import { FALLBACK_DEFAULT_WORKING_MODE, type DefaultWorkingMode } from '../../../shared/workingMode'
import { MODE_ITEMS } from '../chat/workingModeItems.model'

const DEFAULT_MODE_OPTIONS = MODE_ITEMS.filter((item): item is typeof item & { value: DefaultWorkingMode } => item.value !== 'away')

export function DefaultWorkingModeGroup() {
  const mode = useSettingsStore((state) => state.settings.defaultWorkingMode ?? FALLBACK_DEFAULT_WORKING_MODE)
  const setDefaultWorkingMode = useSettingsStore((state) => state.setDefaultWorkingMode)
  return (
    <SettingsGroup title="Working mode">
      <SettingRow
        id="default-working-mode"
        label="Default mode"
        labelAsText
        layout="stacked"
        description="New Sessions you start begin in this mode; existing Sessions keep theirs. Managers, child Sessions and the Personal Agent always start Interactive. Plan mode also starts the agent in plan mode."
      >
        <ToggleGroup
          type="single"
          variant="segmented"
          value={mode}
          onValueChange={(value) => {
            // Radix reports '' when the selected segment is clicked again, and the list has no Away: ignore both.
            const next = DEFAULT_MODE_OPTIONS.find((option) => option.value === value)
            if (next) void setDefaultWorkingMode(next.value)
          }}
          aria-labelledby="default-working-mode-label"
          aria-describedby="default-working-mode-description"
        >
          {DEFAULT_MODE_OPTIONS.map((option) => (
            <ToggleGroupItem key={option.value} id={`default-working-mode-${option.value}`} value={option.value}>
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </SettingRow>
    </SettingsGroup>
  )
}
