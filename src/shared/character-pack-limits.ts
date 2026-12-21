/** The limits Rust enforces on a character pack (folder, zip or import); the picker's error copy reads them so the two never drift. */
export const CHARACTER_PACK_LIMITS = {
  frameSidePx: 512,
  frameMaxBytes: 2 * 1024 * 1024,
  manifestMaxBytes: 64 * 1024,
  idMaxChars: 40,
  maxPacks: 50,
  maxFolderEntries: 1000,
  archiveMaxBytes: 20 * 1024 * 1024,
  archiveMaxEntries: 8
} as const
