import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { appReducesMotion, osPrefersReducedMotion, subscribeOsReducedMotion } from '../../lib/reducedMotion'

export type LoopMode = 'animated' | 'static' | 'forced-colors'

export interface LoopGateState {
  /** True only while a running animation loop is worth its frames. */
  animate: boolean
  /** `static` draws one frame; `forced-colors` draws the idle frame with a system-colour outline. */
  mode: LoopMode
}

interface Signals {
  documentVisible: boolean
  windowFocused: boolean
  onScreen: boolean
  paneFocused: boolean
  hidden: boolean
  osReduced: boolean
  appReduced: boolean
  forcedColors: boolean
}

export const FORCED_COLORS_QUERY = '(forced-colors: active)'
// 30 fps cap; a 60 Hz display delivers 16.7 ms steps, so every second frame passes and 33.3 ms clears this bar.
export const MIN_FRAME_INTERVAL_MS = 33

/** Pure: the loop runs only when nothing hides, blurs, reduces or recolours the character. */
export function deriveLoopGate(s: Signals): LoopGateState {
  const mode: LoopMode = s.forcedColors ? 'forced-colors' : s.osReduced || s.appReduced ? 'static' : 'animated'
  const watched = s.documentVisible && s.windowFocused && s.onScreen && s.paneFocused && !s.hidden
  return { animate: mode === 'animated' && watched, mode }
}

/** True when enough time has passed since the last drawn frame to draw another under the 30 fps cap. */
export function frameBudget(lastDrawMs: number | null, nowMs: number): boolean {
  return lastDrawMs === null || nowMs - lastDrawMs >= MIN_FRAME_INTERVAL_MS
}

export interface LoopGate {
  state(): LoopGateState
  /** The element the off-screen observer watches; `null` stops watching and counts it as on screen. */
  setTarget(target: Element | null): void
  setPaneFocused(focused: boolean): void
  setHidden(hidden: boolean): void
  dispose(): void
}

type Environment = Pick<Signals, 'documentVisible' | 'windowFocused' | 'osReduced' | 'appReduced' | 'forcedColors'>

// Outside a browser (server render) nothing can hide the character, so the signals read "on".
function readEnvironment(): Environment {
  const hasDocument = typeof document !== 'undefined'
  return {
    documentVisible: !hasDocument || document.visibilityState !== 'hidden',
    windowFocused: !hasDocument || document.hasFocus(),
    osReduced: osPrefersReducedMotion(),
    appReduced: appReducesMotion(),
    forcedColors: typeof matchMedia === 'function' && matchMedia(FORCED_COLORS_QUERY).matches
  }
}

/** The subscription half of `useCharacterLoopGate`, free of React so fakes can drive it. */
export function createLoopGate(onChange: (state: LoopGateState) => void): LoopGate {
  const signals: Signals = { ...readEnvironment(), onScreen: true, paneFocused: true, hidden: false }
  let current = deriveLoopGate(signals)
  const teardown: Array<() => void> = []
  let stopIntersection: (() => void) | undefined

  const publish = (): void => {
    const next = deriveLoopGate(signals)
    if (next.animate === current.animate && next.mode === current.mode) return
    current = next
    onChange(next)
  }
  // Focus and visibility are re-read, not trusted from the event, so a missed event cannot stick.
  const refreshDocument = (): void => {
    const env = readEnvironment()
    signals.documentVisible = env.documentVisible
    signals.windowFocused = env.windowFocused
    publish()
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', refreshDocument)
    teardown.push(() => document.removeEventListener('visibilitychange', refreshDocument))
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', refreshDocument)
    window.addEventListener('blur', refreshDocument)
    teardown.push(() => {
      window.removeEventListener('focus', refreshDocument)
      window.removeEventListener('blur', refreshDocument)
    })
  }
  teardown.push(
    subscribeOsReducedMotion((reduced) => {
      signals.osReduced = reduced
      publish()
    })
  )
  if (typeof MutationObserver === 'function' && typeof document !== 'undefined') {
    // `reducedMotion.ts` has no subscribe for the app switch, which only flips this root attribute.
    const observer = new MutationObserver(() => {
      signals.appReduced = appReducesMotion()
      publish()
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-reduce-motion'] })
    teardown.push(() => observer.disconnect())
  }
  if (typeof matchMedia === 'function') {
    const query = matchMedia(FORCED_COLORS_QUERY)
    const onForcedColors = (event: { matches: boolean }): void => {
      signals.forcedColors = event.matches
      publish()
    }
    query.addEventListener('change', onForcedColors)
    teardown.push(() => query.removeEventListener('change', onForcedColors))
  }

  return {
    state: () => current,
    setTarget(target) {
      stopIntersection?.()
      stopIntersection = undefined
      signals.onScreen = true
      if (target && typeof IntersectionObserver === 'function') {
        const observer = new IntersectionObserver((entries) => {
          const latest = entries.at(-1)
          if (!latest) return
          signals.onScreen = latest.isIntersecting
          publish()
        })
        observer.observe(target)
        stopIntersection = () => observer.disconnect()
      }
      publish()
    },
    setPaneFocused(focused) {
      signals.paneFocused = focused
      publish()
    },
    setHidden(hidden) {
      signals.hidden = hidden
      publish()
    },
    dispose() {
      stopIntersection?.()
      stopIntersection = undefined
      for (const stop of teardown.splice(0)) stop()
    }
  }
}

/** Whether the character's loop may run, following every signal live and tearing all of them down on unmount. */
export function useCharacterLoopGate(target: RefObject<Element | null>, flags: { paneFocused: boolean; hidden: boolean }): LoopGateState {
  const [state, setState] = useState<LoopGateState>(() => deriveLoopGate({ ...readEnvironment(), onScreen: true, ...flags }))
  const gateRef = useRef<LoopGate | null>(null)

  useEffect(() => {
    const gate = createLoopGate(setState)
    gateRef.current = gate
    gate.setTarget(target.current)
    return () => {
      gate.dispose()
      gateRef.current = null
    }
  }, [target])
  useEffect(() => gateRef.current?.setPaneFocused(flags.paneFocused), [flags.paneFocused])
  useEffect(() => gateRef.current?.setHidden(flags.hidden), [flags.hidden])

  return state
}

export interface FrameLoop {
  /** Starts or stops requesting frames; stopping cancels the pending request at once. */
  setRunning(running: boolean): void
  dispose(): void
}

/** A requestAnimationFrame loop held to the 30 fps cap; `draw` gets the frame time and the ms since the last draw. */
export function createFrameLoop(draw: (nowMs: number, dtMs: number) => void): FrameLoop {
  let pending = 0
  let running = false
  let lastDrawMs: number | null = null

  const tick = (nowMs: number): void => {
    pending = 0
    if (!running) return
    if (frameBudget(lastDrawMs, nowMs)) {
      draw(nowMs, lastDrawMs === null ? 0 : nowMs - lastDrawMs)
      lastDrawMs = nowMs
    }
    pending = requestAnimationFrame(tick)
  }
  const setRunning = (next: boolean): void => {
    if (next === running) return
    running = next
    if (next) {
      // After a pause the first frame draws at once; the pause is not a long frame.
      lastDrawMs = null
      pending = requestAnimationFrame(tick)
    } else if (pending !== 0) {
      cancelAnimationFrame(pending)
      pending = 0
    }
  }
  return { setRunning, dispose: () => setRunning(false) }
}
