import type { VoiceRecordingStyle } from '../../../shared/model'
import { createClickToggle } from './clickToggle'

type Phase = 'listening' | 'transcribing' | null

export interface ComposerVoiceWiringDeps {
  /** The recording phase on this composer, read per call so a handler never acts on a stale render. */
  phase: () => Phase
  /** The Recording style setting now. */
  setting: () => VoiceRecordingStyle
  /** Resolves true once the backend accepted the recording. */
  start: () => Promise<boolean>
  stop: () => void
  cancel: () => void
  /** Hands a start in flight to the shell's key listener, so Esc or a blur before the backend answers still cancels it. */
  adoptStart: (started: Promise<boolean>) => void
}

export interface ComposerVoiceWiring {
  /** The button's start and stop for the style the recording runs in; click style routes both to one toggle. */
  routes: (style: VoiceRecordingStyle) => { onStart: () => void; onStop: () => void }
  /** The pointer was lost before release: cancel once the start is accepted. */
  onCancel: () => void
  /** The style a recording keeps from its start; with no recording, the setting. Pure, so it is safe to read in render. */
  styleFor: (phase: Phase, setting: VoiceRecordingStyle) => VoiceRecordingStyle
  /** Called from an effect: remembers the setting while nothing records, for a recording the key chord starts. */
  observe: (phase: Phase, setting: VoiceRecordingStyle) => void
}

/** The composer's button wiring without React, so click style's single toggle, the pending start and the style latch are testable. */
export function createComposerVoiceWiring(deps: ComposerVoiceWiringDeps): ComposerVoiceWiring {
  // A release before the backend accepted the start must wait for it, as the chord path does.
  let pending: Promise<boolean> = Promise.resolve(false)
  let latched: VoiceRecordingStyle | null = null

  const begin = (): Promise<boolean> => {
    latched = deps.setting()
    pending = deps.start()
    deps.adoptStart(pending)
    return pending
  }
  const whenAccepted = (run: () => void): void => void pending.then((started) => { if (started) run() })
  const clickToggle = createClickToggle({ start: begin, stop: deps.stop, phase: deps.phase })

  return {
    routes: (style) =>
      style === 'click'
        ? { onStart: clickToggle, onStop: clickToggle }
        : {
            onStart: () => (deps.phase() === 'listening' ? deps.stop() : void begin()),
            onStop: () => (deps.phase() === 'listening' ? deps.stop() : whenAccepted(deps.stop))
          },
    onCancel: () => whenAccepted(deps.cancel),
    styleFor: (phase, setting) => (phase === null ? setting : (latched ?? setting)),
    observe: (phase, setting) => {
      if (phase === null) latched = setting
    }
  }
}
