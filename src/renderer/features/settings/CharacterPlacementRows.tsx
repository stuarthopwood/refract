// Settings > Personal Agent > Character (#2874, FR-031, FR-032): one switch per place the character shows,
// each with a Small / Medium / Large picker that applies while its switch is on.
import { SettingRow } from '@/components/settings/SettingRow'
import { SettingSwitchRow } from '@/components/SettingSwitchRow'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useSettingsStore } from '@/state'
import type { CharacterSize } from '../../../shared/model'
import type { CharacterSizePlacement } from '../../../shared/ipc-avatar'
import { characterPlacementOn, characterSizeIn } from '../../../shared/characterPlacements'
import { sizeToPx } from '../character/characterSize'

interface PlacementDescriptor {
  placement: CharacterSizePlacement
  label: string
  description: string
}

export const CHARACTER_PLACEMENTS: readonly PlacementDescriptor[] = [
  { placement: 'corner', label: 'Chat corner', description: "The animated character in the bottom-right corner of the Personal Agent's chat." },
  { placement: 'row', label: 'Session list row', description: "The character under the Personal Agent's row in the Session list; the row grows to fit it." },
  { placement: 'footer', label: 'Above Add project', description: 'The character at the foot of the Session list, above the Add project button.' }
]

const SIZE_OPTIONS: readonly { size: CharacterSize; label: string }[] = [
  { size: 'small', label: 'Small' },
  { size: 'medium', label: 'Medium' },
  { size: 'large', label: 'Large' }
]

export function switchId(placement: CharacterSizePlacement): string {
  return placement === 'corner' ? 'character-toggle' : `character-toggle-${placement}`
}

export function sizeRowId(placement: CharacterSizePlacement): string {
  return `character-size-${placement}`
}

/** Corner switches through the older setter; the two list placements share one. */
function usePlacementWriter(placement: CharacterSizePlacement): (enabled: boolean) => void {
  const setCorner = useSettingsStore((state) => state.setPersonalAgentCharacter)
  const setPlacement = useSettingsStore((state) => state.setPersonalAgentCharacterPlacement)
  return (enabled) => {
    if (placement === 'corner') void setCorner(enabled)
    else void setPlacement(placement, enabled)
  }
}

function CharacterPlacementRow({ placement, label, description }: PlacementDescriptor) {
  const on = useSettingsStore((state) => characterPlacementOn(state.settings, placement))
  const size = useSettingsStore((state) => characterSizeIn(state.settings, placement))
  const setSize = useSettingsStore((state) => state.setPersonalAgentCharacterSize)
  const write = usePlacementWriter(placement)
  const rowId = sizeRowId(placement)
  return (
    <>
      <SettingSwitchRow id={switchId(placement)} label={label} description={description} checked={on} onCheckedChange={write} />
      <SettingRow
        id={rowId}
        label={`${label} size`}
        labelAsText
        layout="stacked"
        disabled={!on}
        description={on ? 'Applies at once.' : `Turn on ${label} to choose a size.`}
      >
        <ToggleGroup
          type="single"
          variant="segmented"
          value={size}
          disabled={!on}
          onValueChange={(value) => {
            const next = SIZE_OPTIONS.find((option) => option.size === value)
            if (next) void setSize(placement, next.size)
          }}
          aria-labelledby={`${rowId}-label`}
          aria-describedby={`${rowId}-description`}
        >
          {SIZE_OPTIONS.map((option) => (
            <ToggleGroupItem key={option.size} id={`${rowId}-${option.size}`} value={option.size} aria-label={`${option.label}, ${sizeToPx(option.size)} pixels`}>
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </SettingRow>
    </>
  )
}

export function CharacterPlacementRows() {
  return (
    <>
      {CHARACTER_PLACEMENTS.map((descriptor) => (
        <CharacterPlacementRow key={descriptor.placement} {...descriptor} />
      ))}
    </>
  )
}
