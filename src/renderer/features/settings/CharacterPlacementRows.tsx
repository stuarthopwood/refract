// Settings > Personal Agent > Character: one switch per place the character shows, each with a size picker
// (Small to Large, plus Extra large in the chat corner) that applies while its switch is on.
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

const CHARACTER_PLACEMENTS: readonly PlacementDescriptor[] = [
  { placement: 'corner', label: 'Chat corner', description: "The animated character in the bottom-right corner of the Personal Agent's chat." },
  { placement: 'row', label: 'Session list row', description: "The character under the Personal Agent's row in the Session list; the row grows to fit it." },
  { placement: 'footer', label: 'Above Add project', description: 'The character at the foot of the Session list, above the Add project button.' }
]

const SIZE_OPTIONS: readonly { size: CharacterSize; label: string }[] = [
  { size: 'small', label: 'Small' },
  { size: 'medium', label: 'Medium' },
  { size: 'large', label: 'Large' },
  { size: 'xlarge', label: 'Extra large' }
]

// A list slot is capped at 256 px, so only the chat corner can show the fourth size.
function sizeOptionsFor(placement: CharacterSizePlacement): readonly { size: CharacterSize; label: string }[] {
  return placement === 'corner' ? SIZE_OPTIONS : SIZE_OPTIONS.filter((option) => option.size !== 'xlarge')
}

function switchId(placement: CharacterSizePlacement): string {
  return placement === 'corner' ? 'character-toggle' : `character-toggle-${placement}`
}

function sizeRowId(placement: CharacterSizePlacement): string {
  return `character-size-${placement}`
}

function sizeList(placement: CharacterSizePlacement): string {
  return sizeOptionsFor(placement)
    .map((option) => `${option.label} ${sizeToPx(option.size)} px`)
    .join(', ')
}

const SIZE_DESCRIPTION: Record<CharacterSizePlacement, string> = {
  corner: `${sizeList('corner')}. Hidden when the chat pane is narrow or the window is short.`,
  row: `${sizeList('row')}. Shrinks to fit, and is hidden when there's no room.`,
  footer: `${sizeList('footer')}. Shrinks to fit, and is hidden when there's no room.`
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
  const noteId = `${rowId}-note`
  return (
    // One child of the group's divide-y, so no rule falls between a switch and its Size row.
    <div>
      <SettingSwitchRow id={switchId(placement)} label={label} description={description} checked={on} onCheckedChange={write} />
      <SettingRow
        nested
        id={rowId}
        label="Size"
        labelAsText
        layout="stacked"
        disabled={!on}
        description={SIZE_DESCRIPTION[placement]}
        note={
          on ? undefined : (
            <span id={noteId} className="text-xs text-muted-foreground">
              {`Turn on ${label} to choose a size.`}
            </span>
          )
        }
      >
        <ToggleGroup
          type="single"
          variant="segmented"
          value={size}
          disabled={!on}
          onValueChange={(value) => {
            const next = sizeOptionsFor(placement).find((option) => option.size === value)
            if (next) void setSize(placement, next.size)
          }}
          aria-labelledby={`${switchId(placement)}-label ${rowId}-label`}
          aria-describedby={on ? `${rowId}-description` : `${rowId}-description ${noteId}`}
        >
          {sizeOptionsFor(placement).map((option) => (
            <ToggleGroupItem key={option.size} id={`${rowId}-${option.size}`} value={option.size} aria-label={`${option.label}, ${sizeToPx(option.size)} pixels`}>
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </SettingRow>
    </div>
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
