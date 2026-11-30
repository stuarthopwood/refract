// Settings > Sessions > Idle Sessions (#846, spec 145, FR-007): how long an idle Session's agent runs before Refract
// stops it. Choosing a preset applies at once, like the other Settings selects; Custom reveals a minutes field.
import { useState } from 'react'
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useSettingsStore } from '@/state/settings-store'
import { DEFAULT_IDLE_STOP_MINUTES, IDLE_STOP_PRESETS, MAX_IDLE_STOP_MINUTES, MIN_IDLE_STOP_MINUTES, idleStopMinutesOf, type IdleStopMinutes } from '../../../shared/idleStop'
import { NumberUnitField } from './advanced/NumberUnitField'

const CUSTOM = 'custom'
const ROW_ID = 'idle-stop'

function presetValue(minutes: IdleStopMinutes): string {
  return minutes === null ? 'never' : String(minutes)
}

export function IdleStopGroup() {
  const stored = useSettingsStore((state) => idleStopMinutesOf(state.settings))
  const setIdleStopMinutes = useSettingsStore((state) => state.setIdleStopMinutes)
  // Picking Custom saves nothing until a valid number is committed, so the choice itself is local state.
  const [customPicked, setCustomPicked] = useState(false)
  const storedIsPreset = IDLE_STOP_PRESETS.some((preset) => preset.minutes === stored)
  const showCustom = customPicked || !storedIsPreset
  const selectValue = showCustom ? CUSTOM : presetValue(stored)

  function handleSelect(value: string): void {
    if (value === CUSTOM) {
      setCustomPicked(true)
      return
    }
    setCustomPicked(false)
    void setIdleStopMinutes(value === 'never' ? null : Number(value))
  }

  return (
    <SettingsGroup title="Idle Sessions">
      <SettingRow
        id={ROW_ID}
        controlId={`${ROW_ID}-select`}
        label="Stop idle agents after"
        description="Stops the agent of a Session that has sat idle this long, freeing memory. Its history stays, and sending a message wakes it. Sessions you are looking at and Sessions with a background job running are never stopped."
      >
        <div className="flex flex-wrap items-start gap-2">
          <Select value={selectValue} onValueChange={handleSelect}>
            <SelectTrigger id={`${ROW_ID}-select`} aria-describedby={`${ROW_ID}-description`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {IDLE_STOP_PRESETS.map((preset) => (
                <SelectItem key={presetValue(preset.minutes)} value={presetValue(preset.minutes)}>
                  {preset.label}
                </SelectItem>
              ))}
              <SelectItem value={CUSTOM}>Custom</SelectItem>
            </SelectContent>
          </Select>
          {showCustom && (
            <NumberUnitField
              id={`${ROW_ID}-custom`}
              value={stored ?? DEFAULT_IDLE_STOP_MINUTES}
              unit="minutes"
              min={MIN_IDLE_STOP_MINUTES}
              max={MAX_IDLE_STOP_MINUTES}
              labelId={`${ROW_ID}-label`}
              describedBy={`${ROW_ID}-description`}
              onCommit={setIdleStopMinutes}
            />
          )}
        </div>
      </SettingRow>
    </SettingsGroup>
  )
}
