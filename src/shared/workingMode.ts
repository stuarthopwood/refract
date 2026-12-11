import type { Result } from './ipc';

/** A Session's working mode; Approval mode is separate and app-wide. */
export type WorkingMode = 'interactive' | 'plan' | 'grill' | 'away' | 'director';

export const WORKING_MODES: readonly WorkingMode[] = ['interactive', 'plan', 'grill', 'away', 'director'];

/** The modes a new root Session can start in: Away is never persisted, so it is not a default. */
export type DefaultWorkingMode = Exclude<WorkingMode, 'away'>;

/** The mode a root Session starts in while the picker has never been written. */
export const FALLBACK_DEFAULT_WORKING_MODE: DefaultWorkingMode = 'director';

/** Working-mode IPC surface exposed to the renderer. */
export interface WorkingModeApi {
  set(sessionId: string, mode: WorkingMode): Promise<Result<{ mode: WorkingMode; pending?: boolean }>>;
}
