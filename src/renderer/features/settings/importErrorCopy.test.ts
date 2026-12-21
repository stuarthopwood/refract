import { describe, expect, it } from 'vitest'
import { CHARACTER_PACK_LIMITS } from '../../../shared/character-pack-limits'
import { CHARACTER_IMPORT_ERROR_CODES } from '../../../shared/ipc-avatar'
import { importErrorCopy, importRefreshFailedCopy } from './importErrorCopy'

const fail = (code: string, message = '', name?: string) => importErrorCopy({ code, message }, name)

describe('importErrorCopy', () => {
  it('Given a collision with a built-in character, When formatted, Then one sentence names the id and says to rename the pack', () => {
    expect(fail('character-import-exists-builtin', 'juno')).toBe('juno is a built-in character. Rename your pack.')
  })

  it('Given a collision with an installed pack, When formatted, Then it points at Show characters folder', () => {
    expect(fail('character-import-exists-installed', 'rivet-9')).toBe('rivet-9 is already installed. Rename your pack, or use Show characters folder to remove the old one.')
  })

  it('Given a collision with a folder that failed to load, When formatted, Then it says the folder could not load', () => {
    expect(fail('character-import-exists-rejected', 'rivet-9')).toBe("A folder named rivet-9 is already in the characters folder and couldn't load.")
  })

  it('Given a collision, When a different name is passed, Then the id in the message wins', () => {
    expect(fail('character-import-exists-installed', 'rivet-9', 'My Pack')).toMatch(/^rivet-9 is already/)
  })

  it('Given a full characters folder, When formatted, Then it says the folder has too many items, not that there are too many packs', () => {
    expect(fail('character-import-folder-full', '', 'Mine')).toBe("Couldn't add Mine: the characters folder has too many items. Use Show characters folder to tidy it.")
  })

  it('Given no name for the pack, When formatted, Then the copy says "that character pack"', () => {
    expect(fail('character-import-not-a-pack')).toMatch(/^Couldn't add that character pack: /)
  })

  it('Given a name over 40 characters, When formatted, Then it is cut at 40 with an ellipsis', () => {
    const name = 'x'.repeat(CHARACTER_PACK_LIMITS.idMaxChars + 15)
    const copy = fail('character-import-invalid', 'the id is not valid', name)
    expect(copy.startsWith(`Couldn't add ${'x'.repeat(CHARACTER_PACK_LIMITS.idMaxChars)}…: `)).toBe(true)
    expect(copy).not.toContain('x'.repeat(CHARACTER_PACK_LIMITS.idMaxChars + 1))
  })

  it('Given a name of exactly 40 characters, When formatted, Then it is shown whole', () => {
    expect(fail('character-import-invalid', 'bad', 'y'.repeat(40))).toBe(`Couldn't add ${'y'.repeat(40)}: bad`)
  })

  it('Given a long id inside a collision tag, When formatted, Then the sentence uses the capped id', () => {
    const id = 'z'.repeat(60)
    const cut = `${'z'.repeat(40)}…`
    expect(fail('character-import-exists-installed', id)).toBe(`${cut} is already installed. Rename your pack, or use Show characters folder to remove the old one.`)
  })

  it('Given the pack limit, When formatted, Then the number comes from the shared limits and the copy says "character packs"', () => {
    expect(fail('character-import-limit')).toBe(`Couldn't add that character pack: you already have ${CHARACTER_PACK_LIMITS.maxPacks} character packs. Remove one with Show characters folder, then try again.`)
  })

  it('Given a too-large pack, When formatted, Then every size comes from the shared limits', () => {
    expect(fail('character-import-too-large')).toBe("Couldn't add that character pack: a zip can be up to 20 MiB, each picture up to 2 MiB at 512 by 512 pixels, and manifest.json up to 64 KiB.")
  })

  it('Given an unsupported archive, When formatted, Then the entry limit comes from the shared limits', () => {
    expect(fail('character-import-unsupported')).toBe(`Couldn't add that character pack: a zip may hold at most ${CHARACTER_PACK_LIMITS.archiveMaxEntries} plain files, with no folders or encryption. Use a folder pack instead.`)
  })

  it('Given a folder that is not a pack, When formatted, Then it says what a character pack needs', () => {
    expect(fail('character-import-not-a-pack')).toBe("Couldn't add that character pack: it needs manifest.json and the six pictures it names. Pick the folder that holds them.")
  })

  it('Given an unreadable archive, When formatted, Then it says it could not be read', () => {
    expect(fail('character-import-unreadable')).toBe("Couldn't add that character pack: the file or folder couldn't be read.")
  })

  it('Given an invalid pack, When formatted, Then the backend rule is the reason', () => {
    expect(fail('character-import-invalid', 'idle.png is larger than 2 MiB', 'rivet-9')).toBe("Couldn't add rivet-9: idle.png is larger than 2 MiB")
  })

  it('Given a code outside the import set, When formatted, Then the backend message follows the generic lead', () => {
    expect(fail('internal', 'disk full')).toBe("Couldn't add that character pack: disk full")
    expect(fail('internal')).toBe("Couldn't add that character pack: something went wrong.")
  })

  it('Given every import code, When formatted without a message, Then each has its own copy except the invalid code that passes the rule through', () => {
    for (const code of CHARACTER_IMPORT_ERROR_CODES) {
      const copy = fail(code, '', 'a')
      expect(copy.trim().length).toBeGreaterThan(0)
      if (code !== 'character-import-invalid') expect(copy).not.toContain('something went wrong')
    }
  })

  it('Given a code that is a lookalike of an import code, When formatted, Then it is not treated as one and the raw message follows', () => {
    expect(fail('toString', 'raw message')).toBe("Couldn't add that character pack: raw message")
    expect(fail('character-import-exists-builtin ', 'x')).toBe("Couldn't add that character pack: x")
  })
})

describe('importRefreshFailedCopy', () => {
  it('Given an installed pack whose list reload failed, When formatted, Then it says the pack was added and to reopen Settings', () => {
    expect(importRefreshFailedCopy('Mine')).toBe("Added Mine, but the list couldn't refresh. Reopen Settings.")
  })

  it('Given a very long short name, When formatted, Then the name is cut at the id limit', () => {
    const copy = importRefreshFailedCopy('x'.repeat(CHARACTER_PACK_LIMITS.idMaxChars + 20))
    expect(copy).toBe(`Added ${'x'.repeat(CHARACTER_PACK_LIMITS.idMaxChars)}…, but the list couldn't refresh. Reopen Settings.`)
  })
})
