// The click-guard and focus-handoff rules of `BinaryAskRow`, kept pure so they are tested without a DOM.

export type BinaryAnswer = 'yes' | 'no'

/** "You chose Yes": the text that replaces the buttons once the row is answered. */
export function answeredText(answer: BinaryAnswer, yesLabel: string, noLabel: string): string {
  return `You chose ${answer === 'yes' ? yesLabel : noLabel}`
}

/**
 * Runs `handler` unless one is already running or the row is disabled; returns whether it ran.
 * `flag` is a ref, not state, so a second click in the same tick still sees the first.
 */
export async function runOnce(
  flag: { current: boolean },
  blocked: boolean,
  handler: () => void | Promise<void>,
  onBusy: (busy: boolean) => void
): Promise<boolean> {
  if (blocked || flag.current) return false
  flag.current = true
  onBusy(true)
  try {
    await handler()
  } finally {
    flag.current = false
    onBusy(false)
  }
  return true
}

export type RowFocusEvent = { kind: 'focus' } | { kind: 'blur'; targetConnected: boolean; movedWithin: boolean }

/**
 * Whether focus is inside the row after `event`. A blur from an element that was just removed (the
 * buttons give way to the answer) or one that only moved between the row's own controls keeps the
 * previous value, so the handoff still knows focus was inside when the answer lands.
 */
export function focusInsideAfter(previous: boolean, event: RowFocusEvent): boolean {
  if (event.kind === 'focus') return true
  return event.movedWithin || !event.targetConnected ? previous : false
}

/** Focus moves to the answered text only when it was inside the row and nothing else has taken it. */
export function shouldTakeFocus(hadFocusInside: boolean, activeIsPageBody: boolean): boolean {
  return hadFocusInside && activeIsPageBody
}
