import { create } from 'zustand'
import type { Result } from '../../shared/ipc'
import type { OmpSettingRow, OmpSettingsSnapshot, OmpSettingValue } from '../../shared/ompSettings'
import { SAVED_VISIBLE_MS } from '../components/saveStatusView'
import type { KeySave } from './token-guard-store'

// #691: the curated agent settings (Settings > Agent). Each row's value is what `omp config list`
// reports, so the terminal and Refract agree; a change reaches a running Session only for a key the
// catalogue marks `appliesNow`.
interface OmpSettingsState {
  rows: Record<string, OmpSettingRow>
  /** Dotted key to the open Project's scalar text, or `null` for a non-scalar; Refract never edits that file. */
  projectOverrides: Record<string, string | null>
  /** The last write's best-effort failures (the value was saved); a read leaves them alone. */
  warnings: string[]
  loaded: boolean
  /** A failed read; a failed write lands on that key's `saves` entry instead. */
  error: string | null
  /** Per-key write state, kept here so it survives a row remounting; a row with no entry has nothing to report. */
  saves: Record<string, KeySave>
  /** Loads the snapshot; `repositoryId` is the open Project whose `.omp/config.yml` is checked for overrides. */
  load(repositoryId?: string): Promise<void>
  /** Resolves true once the write landed; a failure is recorded on the key and never thrown. */
  set(key: string, value: OmpSettingValue): Promise<boolean>
  reset(key: string): Promise<void>
}

// The Project the last `load` named; later writes pass it so their snapshot keeps the overrides.
let repositoryId: string | undefined
const savedTimers = new Map<string, ReturnType<typeof setTimeout>>()
// A write that returns after a newer write for the same key started must not overwrite that write's Saving….
const writeSeq = new Map<string, number>()
// Snapshots apply in start order, not completion order: a slow load or an earlier write must not
// overwrite what a later request already showed, including across a Project switch.
let requestSeq = 0
let appliedSeq = 0

/** Clears the module-level ordering and timer state between tests. */
export function resetOmpSettingsStoreForTests(): void {
  for (const timer of savedTimers.values()) clearTimeout(timer)
  savedTimers.clear()
  writeSeq.clear()
  requestSeq = 0
  appliedSeq = 0
  repositoryId = undefined
}

export const useOmpSettingsStore = create<OmpSettingsState>((set, get) => {
  const putSave = (key: string, save: KeySave | undefined): void => {
    const saves = { ...get().saves }
    if (save) saves[key] = save
    else delete saves[key]
    set({ saves })
  }

  const applySnapshot = (request: number, snapshot: OmpSettingsSnapshot, warnings?: string[]): void => {
    if (request < appliedSeq) return
    appliedSeq = request
    set({ rows: snapshot.rows, projectOverrides: snapshot.projectOverrides, ...(warnings && { warnings }), loaded: true, error: null })
  }

  const write = async (key: string, pendingValue: OmpSettingValue | undefined, call: () => Promise<Result<OmpSettingsSnapshot>>): Promise<boolean> => {
    clearTimeout(savedTimers.get(key))
    savedTimers.delete(key)
    const seq = (writeSeq.get(key) ?? 0) + 1
    writeSeq.set(key, seq)
    const request = ++requestSeq
    putSave(key, { state: 'saving', pendingValue })
    let error: string | undefined
    try {
      const result = await call()
      if (result.ok) applySnapshot(request, result.value, result.value.warnings)
      else error = result.error.message
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
    if (writeSeq.get(key) !== seq) return error === undefined
    if (error !== undefined) {
      putSave(key, { state: 'error', error })
      return false
    }
    putSave(key, { state: 'saved' })
    savedTimers.set(
      key,
      setTimeout(() => {
        savedTimers.delete(key)
        if (get().saves[key]?.state === 'saved') putSave(key, undefined)
      }, SAVED_VISIBLE_MS)
    )
    return true
  }

  return {
    rows: {},
    projectOverrides: {},
    warnings: [],
    loaded: false,
    error: null,
    saves: {},
    load: async (id) => {
      repositoryId = id
      const request = ++requestSeq
      try {
        const result = await window.refract.ompSettings.get(id)
        if (result.ok) applySnapshot(request, result.value)
        else if (request >= appliedSeq) set({ error: result.error.message })
      } catch (e) {
        if (request >= appliedSeq) set({ error: e instanceof Error ? e.message : String(e) })
      }
    },
    set: (key, value) => write(key, value, () => window.refract.ompSettings.set(key, value, repositoryId)),
    reset: async (key) => void (await write(key, get().rows[key]?.default, () => window.refract.ompSettings.reset(key, repositoryId)))
  }
})
