// "Stop idle agents after" (#846, spec 145). Rust owns the bounds (`store/idle_stop.rs`); these mirror them for the Settings UI.

/** `null` is Never. */
export type IdleStopMinutes = number | null;

export const DEFAULT_IDLE_STOP_MINUTES = 60;
export const MIN_IDLE_STOP_MINUTES = 5;
/** One week. */
export const MAX_IDLE_STOP_MINUTES = 10_080;

/** The preset choices; any other stored value shows as Custom. */
export const IDLE_STOP_PRESETS: readonly { minutes: IdleStopMinutes; label: string }[] = [
  { minutes: null, label: 'Never' },
  { minutes: 15, label: '15 minutes' },
  { minutes: 30, label: '30 minutes' },
  { minutes: 60, label: '1 hour' },
  { minutes: 120, label: '2 hours' },
  { minutes: 240, label: '4 hours' },
];

/** A settings row from before #846 has no key; that reads as the default, not as Never. */
export function idleStopMinutesOf(settings: { idleStopMinutes?: IdleStopMinutes }): IdleStopMinutes {
  return settings.idleStopMinutes === undefined ? DEFAULT_IDLE_STOP_MINUTES : settings.idleStopMinutes;
}

/** The `stopReason` Rust records when the idle reaper stops a Session (`session/agent/idle_stop.rs`). */
export const IDLE_TIMEOUT_STOP_REASON = 'idle-timeout';

/** What a stopped-while-idle Session reads as; the limit may have changed since the stop, so it names no minutes. */
export const IDLE_STOPPED_TEXT = 'Stopped while idle';

/**
 * Whether a message sent to a Session stopped for this reason starts its agent again. Mirrors Rust's
 * `can_auto_start` (`ipc/sessions_agent.rs`) except `worktree-missing`, which keeps its stop banner and a disabled composer.
 */
export function isWakeableStop(stopReason: string | undefined): boolean {
  return stopReason === undefined || stopReason === 'not-started' || stopReason === IDLE_TIMEOUT_STOP_REASON;
}
