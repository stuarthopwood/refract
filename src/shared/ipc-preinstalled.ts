// Pre-installed channels (#2046 commands, #2047 skills and hooks, #2049 the developer's own). `ipc.ts` is at its line cap.

import type { Result } from './ipc'

export const IPC_PREINSTALLED_REQUESTS = {
  PREINSTALLED_COMMANDS_LIST: 'preinstalled.commands.list',
  PREINSTALLED_COMMANDS_SAVE: 'preinstalled.commands.save',
  PREINSTALLED_COMMANDS_SET_ENABLED: 'preinstalled.commands.setEnabled',
  PREINSTALLED_COMMANDS_RESET: 'preinstalled.commands.reset',
  PREINSTALLED_COMMANDS_REMOVE: 'preinstalled.commands.remove',
  PREINSTALLED_ITEMS_LIST: 'preinstalled.items.list',
  PREINSTALLED_ITEMS_SET_ENABLED: 'preinstalled.items.setEnabled',
  PREINSTALLED_ITEMS_RESET: 'preinstalled.items.reset',
  PREINSTALLED_ITEMS_OPEN: 'preinstalled.items.open'
} as const

/** A command the developer can edit; a macro sends `prompt` as the user's turn. */
export interface PreinstalledCommand {
  name: string
  description: string
  prompt: string
  enabled: boolean
  /** True when the developer changed the bundled text, so `reset` has something to restore. */
  edited: boolean
  origin: 'default' | 'user'
  /** Why the slash menu hides it (e.g. a builtin owns the name), or null when it is offered. */
  hiddenReason: string | null
}

export interface PreinstalledCommandInput {
  name: string
  description: string
  prompt: string
}

export type PreinstalledItemKind = 'skill' | 'hook'

/**
 * A skill or hook row. `origin: 'default'` ships with Refract; `origin: 'user'` is one of the developer's
 * own in their omp folders, listed read-only. `path` is the file the developer opens to edit it.
 */
export interface PreinstalledItem {
  kind: PreinstalledItemKind
  name: string
  description: string
  path: string
  /** Set for a default item only: Refract does not switch the developer's own. */
  enabled?: boolean
  /** True when a default file differs from the bundle; always false for the developer's own. */
  edited: boolean
  origin: 'default' | 'user'
  /** Why another skill of the same name makes omp show one of the two prefixed, or null. */
  clash: string | null
}

/** Every call returns the whole list as it now stands; a refused edit is `invalid-argument` with the reason. */
export interface PreinstalledApi {
  commands: {
    list(): Promise<Result<PreinstalledCommand[]>>
    save(input: PreinstalledCommandInput): Promise<Result<PreinstalledCommand[]>>
    setEnabled(name: string, enabled: boolean): Promise<Result<PreinstalledCommand[]>>
    /** Restores the bundled text of a default command. */
    reset(name: string): Promise<Result<PreinstalledCommand[]>>
    remove(name: string): Promise<Result<PreinstalledCommand[]>>
  }
  items: {
    list(): Promise<Result<PreinstalledItem[]>>
    /** Changes only the manifest flag; the next Session start carries it. */
    setEnabled(kind: PreinstalledItemKind, name: string, enabled: boolean): Promise<Result<PreinstalledItem[]>>
    /** Restores a default skill or hook file to the bundle and clears Edited; refused for any other item. */
    reset(kind: PreinstalledItemKind, name: string): Promise<Result<PreinstalledItem[]>>
    /** Opens the listed file in the developer's default editor; the path comes from the list, never the caller. */
    open(kind: PreinstalledItemKind, name: string): Promise<Result<void>>
  }
}

declare module './ipc' {
  interface RefractApi {
    preinstalled: PreinstalledApi
  }
}
