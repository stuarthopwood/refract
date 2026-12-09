// Settings > Personal Agent > Character (#2512, FR-021): the picker for which bundled figure shows in the chat corner.
import { useEffect, useState } from 'react'
import { SettingRow } from '@/components/settings/SettingRow'
import { RADIO_RING_CLASS, RadioGroup, RadioGroupIndicator, RadioGroupItem } from '@/components/ui/radio-group'
import { useSettingsStore } from '@/state'
import type { AvatarManifestView } from '../../../shared/ipc-avatar'
import { loadCharacterFrameUrl } from '../character/characterAssets'

const ROW_ID = 'personal-agent-character'

type PickerCharacter = Pick<AvatarManifestView, 'id' | 'name'>

export interface CharacterPickerRowProps {
  characters: readonly PickerCharacter[]
  defaultCharacterId: string
  storedId: string | undefined
  /** Idle-frame URLs by character id; a tile keeps its empty well until its frame has loaded. */
  frameUrls: Readonly<Record<string, string>>
  disabled: boolean
  onSelect(id: string): void
}

/** An absent or unknown stored id selects the default, matching how Rust resolves it. */
export function resolveSelectedCharacterId(characters: readonly PickerCharacter[], defaultCharacterId: string, storedId: string | undefined): string {
  return storedId !== undefined && characters.some((character) => character.id === storedId) ? storedId : defaultCharacterId
}

export function CharacterPickerRow({ characters, defaultCharacterId, storedId, frameUrls, disabled, onSelect }: CharacterPickerRowProps) {
  return (
    <SettingRow
      id={ROW_ID}
      label="Character"
      labelAsText
      layout="stacked"
      disabled={disabled}
      description="The figure shown in the corner of the chat. Applies at once."
    >
      <RadioGroup
        className="grid grid-cols-3 gap-2 @xl:grid-cols-6"
        value={resolveSelectedCharacterId(characters, defaultCharacterId, storedId)}
        onValueChange={onSelect}
        disabled={disabled}
        aria-labelledby={`${ROW_ID}-label`}
        aria-describedby={`${ROW_ID}-description`}
      >
        {characters.map((character) => (
          <RadioGroupItem key={character.id} value={character.id} variant="tile" aria-label={character.name}>
            <span className={`${RADIO_RING_CLASS} absolute top-1 left-1`} aria-hidden>
              <RadioGroupIndicator />
            </span>
            <span className="flex size-14 items-center justify-center rounded-md bg-muted">
              {frameUrls[character.id] && <img src={frameUrls[character.id]} alt="" aria-hidden draggable={false} className="size-full object-contain" />}
            </span>
            <span className="w-full truncate">{character.name}</span>
          </RadioGroupItem>
        ))}
      </RadioGroup>
    </SettingRow>
  )
}

/** Reads the catalogue and idle frames, and writes the choice through the settings store. */
export function CharacterPicker() {
  const storedId = useSettingsStore((state) => state.settings.personalAgentCharacterId)
  const shown = useSettingsStore((state) => state.settings.personalAgentCharacter ?? true)
  const setPersonalAgentCharacterId = useSettingsStore((state) => state.setPersonalAgentCharacterId)
  const [catalogue, setCatalogue] = useState<{ defaultCharacterId: string; characters: readonly PickerCharacter[] }>()
  const [frameUrls, setFrameUrls] = useState<Record<string, string>>({})

  useEffect(() => {
    let cancelled = false
    void window.refract.avatar.getCharacters().then(async (result) => {
      if (cancelled || !result.ok) return
      setCatalogue(result.value)
      const entries = await Promise.all(result.value.characters.map(async (character) => [character.id, await loadCharacterFrameUrl(character.id, 'idle')] as const))
      if (!cancelled) setFrameUrls(Object.fromEntries(entries))
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (!catalogue) return null
  return (
    <CharacterPickerRow
      characters={catalogue.characters}
      defaultCharacterId={catalogue.defaultCharacterId}
      storedId={storedId}
      frameUrls={frameUrls}
      disabled={!shown}
      onSelect={(id) => void setPersonalAgentCharacterId(id)}
    />
  )
}
