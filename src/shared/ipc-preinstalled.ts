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

/** The fields every skill or hook row has, whoever owns the file. */
interface PreinstalledItemBase {
  kind: PreinstalledItemKind
  name: string
  description: string
  /** The file the developer opens to edit it. */
  path: string
  /** True when a default file differs from the bundle; always false for the developer's own. */
  edited: boolean
  /** Why another skill of the same name is also installed, or null. */
  clash: string | null
}

/**
 * A skill or hook row. `origin: 'default'` ships with Refract and can be switched off; `origin: 'user'`
 * is one of the developer's own in their agent folders, listed read-only with no `enabled`. A default
 * and an own item can share a name, so identity is kind + origin + name.
 */
export type PreinstalledItem =
  | (PreinstalledItemBase & { origin: 'default'; enabled: boolean })
  | (PreinstalledItemBase & { origin: 'user' })

export type PreinstalledItemOrigin = PreinstalledItem['origin']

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
    /**
     * Opens a skill's file in the developer's editor, or shows a hook in its folder so it is never
     * run. The path comes from the list, never the caller; `origin` picks between a default and an
     * own item of the same name.
     */
    open(kind: PreinstalledItemKind, origin: PreinstalledItemOrigin, name: string): Promise<Result<void>>
  }
}

declare module './ipc' {
  interface RefractApi {
    preinstalled: PreinstalledApi
  }
}
