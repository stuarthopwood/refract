// Settings > Personal Agent > Character: the picker for which figure shows in the chat corner.
import { useEffect, useRef, useState } from 'react'
import type { Ref } from 'react'
import { CHARACTER_TILE_WELL_CLASS, CharacterTileWell } from '@/components/character-tile-well'
import { SettingRow } from '@/components/settings/SettingRow'
import { Button } from '@/components/ui/button'
import { RADIO_RING_CLASS, RadioGroup, RadioGroupIndicator, RadioGroupItem } from '@/components/ui/radio-group'
import { Skeleton } from '@/components/ui/skeleton'
import { useSettingsStore } from '@/state'
import type { AvatarApi, AvatarCharacterSummary, CharacterImportKind, RejectedCharacterPack } from '../../../shared/ipc-avatar'
import { loadCharacterFrameUrl } from '../character/characterAssets'
import { forgetUserCharacterImages } from '../character/frameImages'
import { anyCharacterPlacementOn } from '../../../shared/characterPlacements'
import { CHARACTER_IMPORT_ERROR_ID, CharacterPickerFooter } from './CharacterPickerFooter'
import { CharacterAddTile } from './CharacterAddTile'
import { useCharacterImport } from './useCharacterImport'

const MISSING_NOTE_ID = 'personal-agent-character-missing'
const ROW_ID = 'personal-agent-character'
const NOTE_ID = `${ROW_ID}-note`
const STATUS_ID = `${ROW_ID}-status`

type PickerCharacter = Pick<AvatarCharacterSummary, 'id' | 'name' | 'shortName'> & Partial<Pick<AvatarCharacterSummary, 'source'>>

interface PickerCatalogue {
  defaultCharacterId: string
  characters: readonly PickerCharacter[]
  rejected: readonly RejectedCharacterPack[]
}

interface LoadedPicker {
  catalogue: PickerCatalogue
  frameUrls: Record<string, string>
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
  /** The load failed again after a Retry, so the status reads "Still couldn't load." */
  failedAgain?: boolean
  /** The tile group, so the container can hand focus to a tile once a Retry succeeds. */
  groupRef?: Ref<HTMLDivElement>
  onRetry?(): void
  /** Packs the last scan refused, listed under the tiles. */
  rejected?: readonly RejectedCharacterPack[]
  /** Why the characters folder could not be opened. */
  folderError?: string
  showingFolder?: boolean
  /** The grid that holds the tiles and the Add avatar tile, so the container can hand focus back to the latter. */
  gridRef?: Ref<HTMLDivElement>
  /** The last avatar import was refused: the footer says why and the Add avatar tile points at it. */
  importError?: string
  /** An avatar import is running: the Add avatar tile reads "Adding…". */
  importing?: boolean
  /** "Added {name}" after a successful import, announced through the row's status region. */
  announcement?: string
  onImport(kind: CharacterImportKind): void
  onShowFolder(): void
  onSelect(id: string): void
}

/** An absent or unknown stored id selects the default, matching how Rust resolves it. */
export function resolveSelectedCharacterId(characters: readonly PickerCharacter[], defaultCharacterId: string, storedId: string | undefined): string {
  return storedId !== undefined && characters.some((character) => character.id === storedId) ? storedId : defaultCharacterId
}

/** The stored id when no listed character has it (a pack that was deleted or went bad), so the picker can say the default is shown. */
export function storedCharacterMissingId(characters: readonly PickerCharacter[], storedId: string | undefined): string | undefined {
  return storedId && !characters.some((character) => character.id === storedId) ? storedId : undefined
}

/** The tile's accessible name: the visible short name with its whitespace tidied (WCAG 2.5.3); the full name is the description's. */
export function tileAccessibleName(shortName: string): string {
  return shortName.trim().replace(/\s+/g, ' ')
}

const GRID_CLASS = 'grid grid-cols-3 gap-2 @xl:grid-cols-6'
// 24 px of top padding keeps the 16 px ring (4 px inset) clear of the well's corner at six columns.
const TILE_PADDING_CLASS = 'p-2 pt-6'
// The bundled catalogue holds six characters, and the Add avatar tile is the seventh cell.
const PLACEHOLDER_KEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const

/** Moves focus to the checked tile, or the first when none is checked (the Retry button that held it has gone). */
export function focusCheckedTile(group: ParentNode | null): void {
  const tiles = [...(group?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])]
  const target = tiles.find((tile) => tile.getAttribute('aria-checked') === 'true') ?? tiles[0]
  target?.focus()
}

/** After an import: the chosen new tile scrolls into view without a jump; focus returns to the Add avatar tile only when it was on the page or the grid, never pulled from elsewhere. */
export function revealAddedTile(grid: (ParentNode & Node) | null, group: ParentNode | null): void {
  group?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.scrollIntoView({ block: 'nearest' })
  const active = document.activeElement
  if (active && active !== document.body && !grid?.contains(active)) return
  // preventScroll keeps the scroll above from being undone by the Add tile's own position.
  grid?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus({ preventScroll: true })
}

// The first load reads the same words as a Retry, kept off screen (the placeholder tiles already say it) so nothing shifts when the tiles arrive.
function statusText(loading: boolean, loadFailed: boolean, retrying: boolean, failedAgain: boolean): string {
  if (retrying || loading) return 'Loading characters…'
  if (!loadFailed) return ''
  return failedAgain ? "Still couldn't load." : "Characters couldn't load."
}

/** The Settings row: tiles, a same-size placeholder while loading, or a failure note with Retry. */
export function CharacterPickerRow({ characters, defaultCharacterId, storedId, frameUrls, disabled, loadFailed = false, loading = false, retrying = false, failedAgain = false, importing = false, groupRef, gridRef, rejected = [], folderError, importError, announcement = '', showingFolder = false, onRetry, onShowFolder, onImport, onSelect }: CharacterPickerRowProps) {
  const showDisabledNote = disabled && !loadFailed
  const missingId = storedCharacterMissingId(characters, storedId)
  const describedBy = [`${ROW_ID}-description`, showDisabledNote ? NOTE_ID : undefined, missingId !== undefined ? MISSING_NOTE_ID : undefined].filter(Boolean).join(' ')
  const noteText = 'text-xs text-muted-foreground'
  const status = statusText(loading, loadFailed, retrying, failedAgain)
  // One live region stays mounted so each text change is announced; empty, it leaves the layout and the visual flow.
  const note = (
    <>
      <div className={loadFailed ? 'flex min-h-8 flex-wrap items-center gap-2' : 'contents'}>
        <span id={STATUS_ID} role="status" className={status && !loading ? noteText : 'sr-only'}>
          {status || announcement}
        </span>
        {loadFailed && (
          <Button type="button" variant="ghost" size="sm" loading={retrying} onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
      {showDisabledNote && (
        <span id={NOTE_ID} className={noteText}>
          Turn on a character placement to choose a figure.
        </span>
      )}
    </>
  )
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
      {!loadFailed && (
        <div aria-busy={loading}>
          {loading && (
            <div aria-hidden className={`${GRID_CLASS} ${disabled ? 'opacity-50' : ''}`}>
              {PLACEHOLDER_KEYS.map((key) => (
                <div key={key} data-testid="character-picker-placeholder" className={`flex flex-col items-center gap-1 rounded-lg border border-transparent ${TILE_PADDING_CLASS}`}>
                  <Skeleton className={CHARACTER_TILE_WELL_CLASS} />
                  <Skeleton className="h-8 w-3/4" />
                </div>
              ))}
            </div>
          )}
          {!loading && (
            // The radios are `contents`, so they and the Add tile are cells of one grid; the Add tile is outside the group because it is an action.
            <div ref={gridRef} className={GRID_CLASS}>
              <RadioGroup
                ref={groupRef}
                className="contents"
                value={resolveSelectedCharacterId(characters, defaultCharacterId, storedId)}
                onValueChange={onSelect}
                disabled={disabled}
                aria-labelledby={`${ROW_ID}-label`}
                aria-describedby={describedBy}
              >
                {characters.map((character) => {
                  const nameId = `${ROW_ID}-name-${character.id}`
                  const hasLongName = character.name.trim() !== '' && tileAccessibleName(character.name) !== tileAccessibleName(character.shortName)
                  return (
                    <RadioGroupItem
                      key={character.id}
                      value={character.id}
                      variant="tile"
                      className={TILE_PADDING_CLASS}
                      aria-label={character.source === 'user' ? `${tileAccessibleName(character.shortName)}, Yours` : tileAccessibleName(character.shortName)}
                      aria-describedby={hasLongName ? nameId : undefined}
                    >
                      <span className={`${RADIO_RING_CLASS} absolute top-1 left-1 bg-background group-hover/radio-item:bg-muted group-disabled/radio-item:bg-background`} aria-hidden>
                        <RadioGroupIndicator />
                      </span>
                      <CharacterTileWell>{frameUrls[character.id] && <img src={frameUrls[character.id]} alt="" aria-hidden draggable={false} className="size-full object-contain" />}</CharacterTileWell>
                      {/* No clamp: a 40-character short name stays fully visible; the full name is the screen-reader description. */}
                      <span className="min-h-8 w-full [overflow-wrap:anywhere]">{character.shortName}</span>
                      {hasLongName && (
                        <span id={nameId} className="sr-only">
                          {character.name}
                        </span>
                      )}
                    </RadioGroupItem>
                  )
                })}
              </RadioGroup>
              {/* Importing needs no placement, so the tile stays enabled while the radios are off. */}
              <CharacterAddTile loading={importing} describedBy={importError !== undefined ? CHARACTER_IMPORT_ERROR_ID : undefined} onImport={onImport} />
            </div>
          )}
          <CharacterPickerFooter rejected={rejected} missingId={missingId} missingNoteId={MISSING_NOTE_ID} folderError={folderError} importError={importError} showingFolder={showingFolder} loading={loading} onShowFolder={onShowFolder} />
        </div>
      )}
    </SettingRow>
  )
}

/** The catalogue and its idle frames, or `null` when the catalogue cannot be read or the view closed (`signal`). One bad frame costs only its own tile; ids in `held` keep their URL and are not fetched again. */
export async function loadPickerCatalogue(
  api: Pick<AvatarApi, 'getCharacters'>,
  loadUrl: (characterId: string, frame: 'idle') => Promise<string>,
  signal?: AbortSignal,
  held: Readonly<Record<string, string>> = {}
): Promise<LoadedPicker | null> {
  try {
    const result = await api.getCharacters()
    if (signal?.aborted || !result.ok) return null
    const { characters } = result.value
    const settled = await Promise.allSettled(characters.map((character) => (character.id in held ? Promise.resolve(held[character.id]!) : loadUrl(character.id, 'idle'))))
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

function userPackIds(characters: readonly PickerCharacter[]): string[] {
  return characters.filter((character) => character.source === 'user').map((character) => character.id)
}

/** Reads the catalogue and idle frames, and writes the choice through the settings store. */
export function CharacterPicker() {
  const storedId = useSettingsStore((state) => state.settings.personalAgentCharacterId)
  const shown = useSettingsStore((state) => anyCharacterPlacementOn(state.settings))
  const setPersonalAgentCharacterId = useSettingsStore((state) => state.setPersonalAgentCharacterId)
  const [loaded, setLoaded] = useState<LoadedPicker | 'failed'>()
  const [attempt, setAttempt] = useState(0)
  const [retrying, setRetrying] = useState(false)
  const [showingFolder, setShowingFolder] = useState(false)
  const [folderError, setFolderError] = useState<string>()
  const gridRef = useRef<HTMLDivElement>(null)
  const groupRef = useRef<HTMLDivElement>(null)
  const focusAfterLoad = useRef(false)
  // What the tiles show now, so a rescan can tell which user packs it replaces.
  const shownRef = useRef<LoadedPicker | undefined>(undefined)
  const rescanRef = useRef<AbortController | undefined>(undefined)

  // Puts a rescanned catalogue on screen, forgetting the frames of packs that have gone.
  const adopt = (result: LoadedPicker) => {
    const previous = shownRef.current
    if (previous) {
      const kept = new Set(userPackIds(result.catalogue.characters))
      const gone = userPackIds(previous.catalogue.characters).filter((id) => !kept.has(id))
      if (gone.length > 0) forgetUserCharacterImages(gone)
    }
    // The focused tile unmounts when its pack vanishes, which would drop focus to the page.
    const focusedId = groupRef.current?.querySelector<HTMLElement>('[role="radio"]:focus')?.getAttribute('value')
    if (focusedId && !result.catalogue.characters.some((character) => character.id === focusedId)) focusAfterLoad.current = true
    shownRef.current = result
    setFolderError(undefined)
    setLoaded(result)
  }
  const importer = useCharacterImport({
    rescan: rescanRef,
    refresh: async () => {
      const result = await loadPickerCatalogue(window.refract.avatar, loadCharacterFrameUrl, undefined, shownRef.current?.frameUrls)
      if (!result) return false
      adopt(result)
      return true
    },
    select: setPersonalAgentCharacterId,
    storedId: () => useSettingsStore.getState().settings.personalAgentCharacterId
  })
  const importRunning = importer.running

  useEffect(() => {
    const controller = new AbortController()
    void loadPickerCatalogue(window.refract.avatar, loadCharacterFrameUrl, controller.signal).then((result) => {
      if (controller.signal.aborted) return
      setRetrying(false)
      if (!result) focusAfterLoad.current = false
      shownRef.current = result ?? undefined
      setLoaded(result ?? 'failed')
    })
    return () => controller.abort()
  }, [attempt])

  // A pack is added or fixed outside the app, so the window regaining focus rescans; a failed rescan keeps the tiles on screen.
  // An import's own dialog returns focus too, and the import refreshes the catalogue itself.
  useEffect(() => {
    const onFocus = () => {
      const previous = shownRef.current
      if (!previous || importRunning.current) return
      rescanRef.current?.abort()
      const controller = (rescanRef.current = new AbortController())
      void loadPickerCatalogue(window.refract.avatar, loadCharacterFrameUrl, controller.signal, previous.frameUrls).then((result) => {
        if (!result || controller.signal.aborted) return
        adopt(result)
      })
    }
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      rescanRef.current?.abort()
    }
  }, [])

  // The Retry button that held focus unmounts when the tiles arrive, so hand focus to them.
  useEffect(() => {
    if (!loaded || loaded === 'failed' || !focusAfterLoad.current) return
    focusAfterLoad.current = false
    focusCheckedTile(groupRef.current)
  }, [loaded])

  // The reveal flag is set only once the new tile is really chosen, so it is also the cue to reveal it.
  useEffect(() => {
    if (importer.reveal) revealAddedTile(gridRef.current, groupRef.current)
  }, [importer.reveal])

  const showFolder = () => {
    setShowingFolder(true)
    setFolderError(undefined)
    importer.clearImportError()
    void window.refract.avatar.showCharactersFolder().then((result) => {
      setShowingFolder(false)
      if (!result.ok) setFolderError(result.error.message)
    })
  }
  if (!loaded) return <CharacterPickerRow characters={[]} defaultCharacterId="" storedId={undefined} frameUrls={{}} disabled={!shown} loading groupRef={groupRef} onShowFolder={showFolder} onImport={importer.startImport} onSelect={() => undefined} />
  if (loaded === 'failed') {
    const retry = () => {
      focusAfterLoad.current = true
      setRetrying(true)
      setAttempt((count) => count + 1)
    }
    return <CharacterPickerRow characters={[]} defaultCharacterId="" storedId={undefined} frameUrls={{}} disabled loadFailed retrying={retrying} failedAgain={attempt > 0} groupRef={groupRef} onRetry={retry} onShowFolder={showFolder} onImport={importer.startImport} onSelect={() => undefined} />
  }
  return (
    <CharacterPickerRow
      characters={loaded.catalogue.characters}
      defaultCharacterId={loaded.catalogue.defaultCharacterId}
      storedId={storedId}
      frameUrls={loaded.frameUrls}
      disabled={!shown}
      groupRef={groupRef}
      gridRef={gridRef}
      rejected={loaded.catalogue.rejected}
      folderError={folderError}
      importError={importer.importError}
      importing={importer.importing}
      announcement={importer.announcement}
      showingFolder={showingFolder}
      onShowFolder={showFolder}
      onImport={importer.startImport}
      onSelect={(id) => {
        setFolderError(undefined)
        importer.clearImportError()
        void setPersonalAgentCharacterId(id)
      }}
    />
  )
}
