// Manager Sessions (#2673): the Use Managers setting, `sessions.tellDirector` and the `manager` flag on
// the Session summary. Kept out of ipc.ts and model.ts, which are at their file-size caps.

import type { Result } from './ipc'
import type { Settings } from './model'

export const IPC_MANAGER_REQUESTS = {
  SESSIONS_TELL_DIRECTOR: 'sessions.tellDirector',
  SETTINGS_SET_USE_MANAGERS: 'settings.setUseManagers'
} as const

/** The Director's delivery word, as `refract_send_session_message` reports it. */
export interface TellDirectorResult {
  outcome: string
}

export interface ManagerSessionsApi {
  /** Main reads the Director from the Manager's row; the draft belongs to the caller until this resolves ok. */
  tellDirector(sessionId: string, text: string): Promise<Result<TellDirectorResult>>
}

export interface ManagerSettingsApi {
  /** Changes only what a Director may create from then on; running Managers are untouched. */
  setUseManagers(enabled: boolean): Promise<Result<Settings>>
}

declare module './ipc' {
  interface SessionSummaryFields {
    /** A child Session of a Director that takes side questions only; absent on old rows. */
    manager?: boolean
  }
}

declare module './model' {
  interface Settings {
    /** On by default; absent reads as on. */
    useManagers?: boolean
  }
}
