// Settings > Personal Agent > Character: the one-line copy for a refused `avatar.importPack`.
import { CHARACTER_PACK_LIMITS } from '../../../shared/character-pack-limits'
import type { CharacterImportErrorCode } from '../../../shared/ipc-avatar'

const LIMITS = CHARACTER_PACK_LIMITS
const FALLBACK_NAME = 'that character pack'
const MIB = 1024 * 1024

/** What the picker needs of a failed import; `code` stays a string because other IPC codes can arrive too. */
export interface ImportFailure {
  code: string
  message: string
}

/** A name cut at the id limit so a hostile or long one cannot break the layout. */
function cappedName(name: string): string {
  const chars = [...name]
  return chars.length > LIMITS.idMaxChars ? `${chars.slice(0, LIMITS.idMaxChars).join('')}…` : name
}

const mib = (bytes: number) => `${bytes / MIB} MiB`
const kib = (bytes: number) => `${bytes / 1024} KiB`

// Rust names the colliding pack id in the message of each of the three exists-* codes.
const COLLISION_COPY: Partial<Record<CharacterImportErrorCode, (id: string) => string>> = {
  'character-import-exists-builtin': (id) => `${id} is a built-in character. Rename your pack.`,
  'character-import-exists-installed': (id) => `${id} is already installed. Rename your pack, or use Show characters folder to remove the old one.`,
  'character-import-exists-rejected': (id) => `A folder named ${id} is already in the characters folder and couldn't load.`
}

const FIXED_REASON: Partial<Record<CharacterImportErrorCode, () => string>> = {
  'character-import-limit': () => `you already have ${LIMITS.maxPacks} character packs. Remove one with Show characters folder, then try again.`,
  'character-import-too-large': () => `a zip can be up to ${mib(LIMITS.archiveMaxBytes)}, each picture up to ${mib(LIMITS.frameMaxBytes)} at ${LIMITS.frameSidePx} by ${LIMITS.frameSidePx} pixels, and manifest.json up to ${kib(LIMITS.manifestMaxBytes)}.`,
  'character-import-unsupported': () => `a zip may hold at most ${LIMITS.archiveMaxEntries} plain files, with no folders or encryption. Use a folder pack instead.`,
  'character-import-not-a-pack': () => 'it needs manifest.json and the six pictures it names. Pick the folder that holds them.',
  'character-import-unreadable': () => "the file or folder couldn't be read."
}

/** "Couldn't add <name>: <reason>"; the name is the pack id when the error carries one, else "that character pack". */
export function importErrorCopy({ code, message }: ImportFailure, name?: string): string {
  const collisionCopy = COLLISION_COPY[code as CharacterImportErrorCode]
  if (collisionCopy) {
    const id = cappedName(message)
    return `Couldn't add ${id}: ${collisionCopy(id)}`
  }
  const lead = `Couldn't add ${name === undefined || name === '' ? FALLBACK_NAME : cappedName(name)}`
  const fixed = FIXED_REASON[code as CharacterImportErrorCode]
  return `${lead}: ${fixed ? fixed() : message || 'something went wrong.'}`
}
