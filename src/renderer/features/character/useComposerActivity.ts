import { useEffect } from 'react'
import { useDraftStore } from '@/state/draft-store'

/** How long the composer may sit blurred with a draft before the character stops listening. */
export const BLUR_IDLE_MS = 3000

export interface ComposerActivity {
  /** Reports the draft's emptiness; only a change in it can send. */
  setDraftNonEmpty(nonEmpty: boolean): void
  composerBlurred(): void
  composerFocused(): void
  dispose(): void
}

/**
 * The transition logic of `useComposerActivity`: one `send` per active/inactive change and never
 * a draft's text, so a keystroke inside a non-empty draft is silent.
 */
export function createComposerActivity(send: (active: boolean) => void): ComposerActivity {
  let active = false
  let blurTimer: ReturnType<typeof setTimeout> | undefined
  const cancelBlurTimer = (): void => {
    clearTimeout(blurTimer)
    blurTimer = undefined
  }
  const set = (next: boolean): void => {
    if (next === active) return
    active = next
    send(next)
  }
  return {
    setDraftNonEmpty(nonEmpty) {
      // Emptying the draft (cleared, or sent) ends the activity at once, so its blur timer is moot.
      if (!nonEmpty) cancelBlurTimer()
      set(nonEmpty)
    },
    composerBlurred() {
      if (!active) return
      cancelBlurTimer()
      blurTimer = setTimeout(() => set(false), BLUR_IDLE_MS)
    },
    composerFocused: cancelBlurTimer,
    dispose: cancelBlurTimer
  }
}

interface FocusTargetLike {
  closest?(selector: string): { closest?(selector: string): { getAttribute(name: string): string | null } | null } | null
}

// Looks the composer up by its `data-composer-input` attribute and enclosing pane, so `MessageInput`
// needs no change and a Session's composer is told apart from another pane's.
function composerSessionId(target: EventTarget | null): string | null {
  const composer = (target as FocusTargetLike | null)?.closest?.('[data-composer-input]')
  return composer?.closest?.('[data-session-pane]')?.getAttribute('data-session-pane') ?? null
}

/**
 * Watches one Personal Agent Session's draft and composer focus and reports active/inactive through
 * `send`; returns the stop function. Takes the document so a fake can drive it.
 */
export function watchComposerActivity(sessionId: string, send: (sessionId: string, active: boolean) => void, doc: Pick<Document, 'addEventListener' | 'removeEventListener'> = document): () => void {
  const activity = createComposerActivity((active) => send(sessionId, active))
  const onFocusIn = (event: Event): void => {
    if (composerSessionId(event.target) === sessionId) activity.composerFocused()
  }
  const onFocusOut = (event: Event): void => {
    if (composerSessionId(event.target) === sessionId) activity.composerBlurred()
  }
  doc.addEventListener('focusin', onFocusIn)
  doc.addEventListener('focusout', onFocusOut)

  // Seed from the draft already there, so a draft that predates the subscription still counts.
  activity.setDraftNonEmpty((useDraftStore.getState().bySession[sessionId]?.text.length ?? 0) > 0)
  // The draft store notifies on every keystroke; `setDraftNonEmpty` swallows all but the transitions.
  const unsubscribe = useDraftStore.subscribe((state) => activity.setDraftNonEmpty((state.bySession[sessionId]?.text.length ?? 0) > 0))

  return () => {
    unsubscribe()
    doc.removeEventListener('focusin', onFocusIn)
    doc.removeEventListener('focusout', onFocusOut)
    activity.dispose()
    activity.setDraftNonEmpty(false)
  }
}

/** Tells Rust when the developer starts or stops composing; `null` (a Project Session) never calls. */
export function useComposerActivity(personalAgentSessionId: string | null): void {
  useEffect(() => {
    if (personalAgentSessionId === null) return undefined
    return watchComposerActivity(personalAgentSessionId, (id, active) => void window.refract.avatar.userActive(id, active))
  }, [personalAgentSessionId])
}
