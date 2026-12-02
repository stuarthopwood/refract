import { useEffect, useMemo, useState } from 'react'

export interface TransientFlag {
  /** Raises the flag and restarts its timeout. */
  show(): void
  /** Lowers it at once, cancelling the timeout. */
  hide(): void
  dispose(): void
}

/** The timer half of `useTransientFlag`, free of React so fake timers can drive it. */
export function createTransientFlag(ms: number, onChange: (on: boolean) => void): TransientFlag {
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => clearTimeout(timer)
  return {
    show() {
      cancel()
      onChange(true)
      timer = setTimeout(() => onChange(false), ms)
    },
    hide() {
      cancel()
      onChange(false)
    },
    dispose: cancel
  }
}

/** A flag that raises on `show` and lowers itself after `ms`, for a cue that must not outstay its moment. */
export function useTransientFlag(ms: number): [boolean, TransientFlag['show'], TransientFlag['hide']] {
  const [on, setOn] = useState(false)
  const flag = useMemo(() => createTransientFlag(ms, setOn), [ms])
  useEffect(() => flag.dispose, [flag])
  return [on, flag.show, flag.hide]
}
