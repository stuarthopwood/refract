// Pre-installed command channels (#2046, FR-304 to FR-307). `ipc.ts` is at its line cap.

import type { Result } from './ipc'

export const IPC_PREINSTALLED_REQUESTS = {
  PREINSTALLED_COMMANDS_LIST: 'preinstalled.commands.list',
  PREINSTALLED_COMMANDS_SAVE: 'preinstalled.commands.save',
  PREINSTALLED_COMMANDS_SET_ENABLED: 'preinstalled.commands.setEnabled',
  PREINSTALLED_COMMANDS_RESET: 'preinstalled.commands.reset',
  PREINSTALLED_COMMANDS_REMOVE: 'preinstalled.commands.remove'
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
}

declare module './ipc' {
  interface RefractApi {
    preinstalled: PreinstalledApi
  }
}
