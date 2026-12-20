// Settings > Personal Agent > Character (#2512, FR-021): the picker for which bundled figure shows in the chat corner.
import { useEffect, useState } from 'react'
import { SettingRow } from '@/components/settings/SettingRow'
import { Button } from '@/components/ui/button'
import { RADIO_RING_CLASS, RadioGroup, RadioGroupIndicator, RadioGroupItem } from '@/components/ui/radio-group'
import { Skeleton } from '@/components/ui/skeleton'
import { useSettingsStore } from '@/state'
import type { AvatarApi, AvatarManifestView } from '../../../shared/ipc-avatar'
import { loadCharacterFrameUrl } from '../character/characterAssets'
import { anyCharacterPlacementOn } from '../../../shared/characterPlacements'

const ROW_ID = 'personal-agent-character'
const NOTE_ID = `${ROW_ID}-note`

type PickerCharacter = Pick<AvatarManifestView, 'id' | 'name' | 'shortName'>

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
  /** The catalogue could not be read: the row shows a note and a Retry button instead of tiles. */
  loadFailed?: boolean
  /** The catalogue is still loading: the row holds the tiles' place so nothing shifts when they arrive. */
  loading?: boolean
  /** A Retry is in flight. */
  retrying?: boolean
  onRetry?(): void
  onSelect(id: string): void
}

/** An absent or unknown stored id selects the default, matching how Rust resolves it. */
export function resolveSelectedCharacterId(characters: readonly PickerCharacter[], defaultCharacterId: string, storedId: string | undefined): string {
  return storedId !== undefined && characters.some((character) => character.id === storedId) ? storedId : defaultCharacterId
}

const GRID_CLASS = 'grid grid-cols-3 gap-2 @xl:grid-cols-6'
// 24 px of top padding keeps the 16 px ring (4 px inset) clear of the well's corner at six columns.
const TILE_PADDING_CLASS = 'p-2 pt-6'
const WELL_CLASS = 'aspect-square h-auto w-14 max-w-full'
// The bundled catalogue holds six characters.
const PLACEHOLDER_KEYS = ['a', 'b', 'c', 'd', 'e', 'f'] as const

/** The Settings row: tiles, a same-size placeholder while loading, or a failure note with Retry. */
export function CharacterPickerRow({ characters, defaultCharacterId, storedId, frameUrls, disabled, loadFailed = false, loading = false, retrying = false, onRetry, onSelect }: CharacterPickerRowProps) {
  const showDisabledNote = disabled && !loadFailed
  const noteText = 'text-xs text-muted-foreground'
  const note = loadFailed ? (
    <div className="flex items-center gap-2">
      <span id={NOTE_ID} role="status" className={noteText}>
        Characters couldn't load.
      </span>
      <Button type="button" variant="ghost" size="sm" loading={retrying} onClick={onRetry}>
        Retry
      </Button>
    </div>
  ) : showDisabledNote ? (
    <span id={NOTE_ID} className={noteText}>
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
      description={loadFailed ? 'The figure every placement shows.' : 'The figure every placement shows. Applies at once.'}
      note={note}
    >
      {loading && (
        <div aria-hidden className={GRID_CLASS}>
          {PLACEHOLDER_KEYS.map((key) => (
            <div key={key} data-testid="character-picker-placeholder" className={`flex flex-col items-center gap-1 rounded-lg border border-transparent ${TILE_PADDING_CLASS}`}>
              <Skeleton className={WELL_CLASS} />
              <Skeleton className="h-4 w-3/4" />
            </div>
          ))}
        </div>
      )}
      {!loading && !loadFailed && (
        <RadioGroup
          className={GRID_CLASS}
          value={resolveSelectedCharacterId(characters, defaultCharacterId, storedId)}
          onValueChange={onSelect}
          disabled={disabled}
          aria-labelledby={`${ROW_ID}-label`}
          aria-describedby={showDisabledNote ? `${ROW_ID}-description ${NOTE_ID}` : `${ROW_ID}-description`}
        >
          {characters.map((character) => (
            <RadioGroupItem key={character.id} value={character.id} variant="tile" className="pt-6" aria-label={character.name}>
              <span className={`${RADIO_RING_CLASS} absolute top-1 left-1 bg-background group-hover/radio-item:bg-muted group-disabled/radio-item:bg-background`} aria-hidden>
                <RadioGroupIndicator />
              </span>
              <span className={`flex items-center justify-center rounded-md bg-muted ${WELL_CLASS}`}>
                {frameUrls[character.id] && <img src={frameUrls[character.id]} alt="" aria-hidden draggable={false} className="size-full object-contain" />}
              </span>
              <span className="line-clamp-2 w-full">{character.shortName}</span>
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
  const [attempt, setAttempt] = useState(0)
  const [retrying, setRetrying] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void loadPickerCatalogue(window.refract.avatar, loadCharacterFrameUrl, controller.signal).then((result) => {
      if (controller.signal.aborted) return
      setRetrying(false)
      setLoaded(result ?? 'failed')
    })
    return () => controller.abort()
  }, [attempt])

  if (!loaded) return <CharacterPickerRow characters={[]} defaultCharacterId="" storedId={undefined} frameUrls={{}} disabled={!shown} loading onSelect={() => undefined} />
  if (loaded === 'failed') {
    const retry = () => {
      setRetrying(true)
      setAttempt((count) => count + 1)
    }
    return <CharacterPickerRow characters={[]} defaultCharacterId="" storedId={undefined} frameUrls={{}} disabled loadFailed retrying={retrying} onRetry={retry} onSelect={() => undefined} />
  }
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
