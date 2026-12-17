// Settings > Personal Agent > Character (#2512, FR-021): the picker for which bundled figure shows in the chat corner.
import { useEffect, useState } from 'react'
import { SettingRow } from '@/components/settings/SettingRow'
import { RADIO_RING_CLASS, RadioGroup, RadioGroupIndicator, RadioGroupItem } from '@/components/ui/radio-group'
import { useSettingsStore } from '@/state'
import type { AvatarApi, AvatarManifestView } from '../../../shared/ipc-avatar'
import { loadCharacterFrameUrl } from '../character/characterAssets'
import { anyCharacterPlacementOn } from '../../../shared/characterPlacements'

const ROW_ID = 'personal-agent-character'
const NOTE_ID = `${ROW_ID}-note`

type PickerCharacter = Pick<AvatarManifestView, 'id' | 'name'>

interface PickerCatalogue {
  defaultCharacterId: string
  characters: readonly PickerCharacter[]
}

export interface CharacterPickerRowProps {
  characters: readonly PickerCharacter[]
  defaultCharacterId: string
  storedId: string | undefined
  /** Idle-frame URLs by character id; a tile keeps its empty well when its frame did not load. */
  frameUrls: Readonly<Record<string, string>>
  disabled: boolean
  /** The catalogue could not be read: the row shows a note instead of tiles. */
  loadFailed?: boolean
  onSelect(id: string): void
}

/** An absent or unknown stored id selects the default, matching how Rust resolves it. */
export function resolveSelectedCharacterId(characters: readonly PickerCharacter[], defaultCharacterId: string, storedId: string | undefined): string {
  return storedId !== undefined && characters.some((character) => character.id === storedId) ? storedId : defaultCharacterId
}

export function CharacterPickerRow({ characters, defaultCharacterId, storedId, frameUrls, disabled, loadFailed = false, onSelect }: CharacterPickerRowProps) {
  const hiddenNote = disabled && !loadFailed
  const note = loadFailed ? (
    <span id={NOTE_ID} className="text-xs text-muted-foreground">
      Characters couldn't load.
    </span>
  ) : hiddenNote ? (
    <span id={NOTE_ID} className="text-xs text-muted-foreground">
      Turn on a character placement to choose a figure.
    </span>
  ) : undefined
  return (
    <SettingRow
      id={ROW_ID}
      label="Character"
      labelAsText
      layout="stacked"
      disabled={disabled || loadFailed}
      description="The figure every placement shows. Applies at once."
      note={note}
    >
      {!loadFailed && (
        <RadioGroup
          className="grid grid-cols-3 gap-2 @xl:grid-cols-6"
          value={resolveSelectedCharacterId(characters, defaultCharacterId, storedId)}
          onValueChange={onSelect}
          disabled={disabled}
          aria-labelledby={`${ROW_ID}-label`}
          aria-describedby={hiddenNote ? `${ROW_ID}-description ${NOTE_ID}` : `${ROW_ID}-description`}
        >
          {characters.map((character) => (
            <RadioGroupItem key={character.id} value={character.id} variant="tile" aria-label={character.name}>
              <span className={`${RADIO_RING_CLASS} absolute top-1 left-1 bg-background`} aria-hidden>
                <RadioGroupIndicator />
              </span>
              <span className="flex size-14 max-w-full items-center justify-center rounded-md bg-muted">
                {frameUrls[character.id] && <img src={frameUrls[character.id]} alt="" aria-hidden draggable={false} className="size-full object-contain" />}
              </span>
              <span className="w-full truncate" title={character.name}>
                {character.name}
              </span>
            </RadioGroupItem>
          ))}
        </RadioGroup>
      )}
    </SettingRow>
  )
}

/** The catalogue and its idle frames, or `null` when the catalogue cannot be read or the view closed (`signal`). One bad frame costs only its own tile. */
export async function loadPickerCatalogue(
  api: Pick<AvatarApi, 'getCharacters'>,
  loadUrl: (characterId: string, frame: 'idle') => Promise<string>,
  signal?: AbortSignal
): Promise<{ catalogue: PickerCatalogue; frameUrls: Record<string, string> } | null> {
  try {
    const result = await api.getCharacters()
    if (signal?.aborted || !result.ok) return null
    const { characters } = result.value
    const settled = await Promise.allSettled(characters.map((character) => loadUrl(character.id, 'idle')))
    if (signal?.aborted) return null
    const frameUrls: Record<string, string> = {}
    settled.forEach((entry, index) => {
      const character = characters[index]
      if (character && entry.status === 'fulfilled') frameUrls[character.id] = entry.value
    })
    return { catalogue: result.value, frameUrls }
  } catch {
    return null
  }
}

/** Reads the catalogue and idle frames, and writes the choice through the settings store. */
export function CharacterPicker() {
  const storedId = useSettingsStore((state) => state.settings.personalAgentCharacterId)
  const shown = useSettingsStore((state) => anyCharacterPlacementOn(state.settings))
  const setPersonalAgentCharacterId = useSettingsStore((state) => state.setPersonalAgentCharacterId)
  const [loaded, setLoaded] = useState<{ catalogue: PickerCatalogue; frameUrls: Record<string, string> } | 'failed'>()

  useEffect(() => {
    const controller = new AbortController()
    void loadPickerCatalogue(window.refract.avatar, loadCharacterFrameUrl, controller.signal).then((result) => {
      if (!controller.signal.aborted) setLoaded(result ?? 'failed')
    })
    return () => controller.abort()
  }, [])

  if (!loaded) return null
  if (loaded === 'failed') return <CharacterPickerRow characters={[]} defaultCharacterId="" storedId={undefined} frameUrls={{}} disabled loadFailed onSelect={() => undefined} />
  return (
    <CharacterPickerRow
      characters={loaded.catalogue.characters}
      defaultCharacterId={loaded.catalogue.defaultCharacterId}
      storedId={storedId}
      frameUrls={loaded.frameUrls}
      disabled={!shown}
      onSelect={(id) => void setPersonalAgentCharacterId(id)}
    />
  )
}
