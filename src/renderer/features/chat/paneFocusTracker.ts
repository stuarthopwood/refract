/** The slice of `document` and the frame scheduler the tracker needs, so a test drives it without a DOM. */
export interface PaneFocusEnv {
  document: {
    activeElement: Element | null
    addEventListener(type: 'focusin' | 'focusout', listener: () => void): void
    removeEventListener(type: 'focusin' | 'focusout', listener: () => void): void
  }
  requestFrame(callback: () => void): number
  cancelFrame(id: number): void
}

export interface PaneFocusTracker {
  /** Whether focus was inside the pane the last time it settled. */
  hadFocus(): boolean
  dispose(): void
}

/**
 * Tracks whether the pane holds focus. `focusin` never fires when focus falls to <body>, so a `focusout` re-reads the active element a
 * frame later, once it has settled (it stays put when only the window blurs). `dispose` cancels that pending frame, so an unmount
 * never writes to a pane that is gone.
 */
export function trackPaneFocus(pane: () => Element | null, env: PaneFocusEnv, onChange: (focused: boolean) => void = () => {}): PaneFocusTracker {
  let focused = false
  let pendingFrame: number | null = null
  const update = () => {
    pendingFrame = null
    focused = pane()?.contains(env.document.activeElement) ?? false
    onChange(focused)
  }
  const onFocusOut = () => {
    if (pendingFrame !== null) env.cancelFrame(pendingFrame)
    pendingFrame = env.requestFrame(update)
  }
  update()
  env.document.addEventListener('focusin', update)
  env.document.addEventListener('focusout', onFocusOut)
  return {
    hadFocus: () => focused,
    dispose: () => {
      env.document.removeEventListener('focusin', update)
      env.document.removeEventListener('focusout', onFocusOut)
      if (pendingFrame !== null) env.cancelFrame(pendingFrame)
      pendingFrame = null
    }
  }
}
