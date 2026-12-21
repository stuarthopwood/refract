// Settings > Personal Agent > Character: one avatar import at a time, from the native dialog to the new tile being chosen.
import { useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import type { CharacterImportKind } from '../../../shared/ipc-avatar'
import { importErrorCopy } from './importErrorCopy'

export interface CharacterImportOptions {
  /** The window-focus rescan that the native dialog would otherwise trigger; it stops when an import starts. */
  rescan: MutableRefObject<AbortController | undefined>
  /** Reloads the catalogue so the new pack has a tile; resolves `false` when the reload failed. */
  refresh(): Promise<boolean>
  select(id: string): Promise<void>
}

export interface CharacterImport {
  importing: boolean
  /** True from the moment an import starts until it settles, so the focus rescan can skip itself. */
  running: MutableRefObject<boolean>
  importError: string | undefined
  /** "Added {shortName}" after a success, for the screen-reader status; empty otherwise. */
  announcement: string
  clearImportError(): void
  startImport(kind: CharacterImportKind): void
}

export function useCharacterImport({ rescan, refresh, select }: CharacterImportOptions): CharacterImport {
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string>()
  const [announcement, setAnnouncement] = useState('')
  const running = useRef(false)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const run = async (kind: CharacterImportKind) => {
    const result = await window.refract.avatar.importPack(kind)
    if (!alive.current) return
    if (!result.ok) {
      setImportError(importErrorCopy({ code: result.error.code, message: result.error.message }))
      return
    }
    const added = result.value
    // A cancelled dialog is not an error and changes nothing.
    if (added === null) return
    if (await refresh()) await select(added.id)
    if (alive.current) setAnnouncement(`Added ${added.shortName}`)
  }

  const startImport = (kind: CharacterImportKind) => {
    if (running.current) return
    running.current = true
    rescan.current?.abort()
    setImporting(true)
    setImportError(undefined)
    setAnnouncement('')
    void run(kind).finally(() => {
      running.current = false
      if (alive.current) setImporting(false)
    })
  }

  return { importing, running, importError, announcement, clearImportError: () => setImportError(undefined), startImport }
}
