// The click-guard and focus-handoff rules of `BinaryAskRow`, kept pure so they are tested without a DOM.

export type BinaryAnswer = 'yes' | 'no'

/** "You chose Yes": the text that replaces the buttons once the row is answered. */
export function answeredText(answer: BinaryAnswer, yesLabel: string, noLabel: string): string {
  return `You chose ${answer === 'yes' ? yesLabel : noLabel}`
}

/** Runs `handler` unless one is running or the row is blocked; `flag` is a ref so a same-tick second click still sees the first. */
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

/** Focus counts as inside after a blur only when the blurred node was removed (the buttons give way to the answer) or focus moved within the row. */
export function focusInsideAfter(previous: boolean, event: RowFocusEvent): boolean {
  if (event.kind === 'focus') return true
  return event.movedWithin || !event.targetConnected ? previous : false
}

/** Focus moves to the answered text only when it was inside the row and nothing else has taken it. */
export function shouldTakeFocus(hadFocusInside: boolean, activeIsPageBody: boolean): boolean {
  return hadFocusInside && activeIsPageBody
}
