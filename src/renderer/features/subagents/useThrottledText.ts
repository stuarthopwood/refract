import { useEffect, useRef, useState } from 'react'

/** A row's working-on text changes at most once a second: a step stream faster than that is unreadable and tiring. */
export const THROTTLE_WINDOW_MS = 1000

export interface TextThrottle<T> {
  /** Shows `value` at once when the window is open, else keeps the latest and shows it when the window ends. */
  push(value: T): void
  /** Shows `value` at once and restarts the window, dropping any pending one. */
  reset(value: T): void
  dispose(): void
}

/** The timer half of `useThrottledText`, free of React so fake timers can drive it: leading plus trailing edge, one timer. */
export function createTextThrottle<T>(onShow: (value: T) => void, windowMs = THROTTLE_WINDOW_MS): TextThrottle<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: { value: T } | undefined
  let shownAt = Number.NEGATIVE_INFINITY
  const show = (value: T) => {
    shownAt = performance.now()
    onShow(value)
  }
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
    pending = undefined
  }
  const flush = () => {
    timer = undefined
    const next = pending
    pending = undefined
    if (next) show(next.value)
  }
  return {
    push(value) {
      const wait = shownAt + windowMs - performance.now()
      if (wait <= 0) {
        cancel()
        show(value)
        return
      }
      pending = { value }
      timer ??= setTimeout(flush, wait)
    },
    reset(value) {
      cancel()
      show(value)
    },
    dispose: cancel
  }
}

/** `text` changed at most once a second. A change of `resetKey` (the row's status) shows the new text at once, so a settled row never keeps a stale running line. */
export function useThrottledText(text: string | null, resetKey: string): string | null {
  const [shown, setShown] = useState({ text, resetKey })
  const control = useRef<{ resetKey: string; throttle: TextThrottle<string | null> | undefined }>({ resetKey, throttle: undefined })
  useEffect(() => {
    const throttle = createTextThrottle<string | null>((value) => {
      const key = control.current.resetKey
      setShown((prev) => (prev.text === value && prev.resetKey === key ? prev : { text: value, resetKey: key }))
    })
    control.current.throttle = throttle
    return () => {
      throttle.dispose()
      control.current.throttle = undefined
    }
  }, [])
  useEffect(() => {
    const current = control.current
    const changed = current.resetKey !== resetKey
    current.resetKey = resetKey
    if (changed) current.throttle?.reset(text)
    else current.throttle?.push(text)
  }, [text, resetKey])
  // Between a status change and its effect the old text would show for one frame; the new status shows its own text.
  return shown.resetKey === resetKey ? shown.text : text
}
