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
  osReduced: boolean
  appReduced: boolean
  forcedColors: boolean
  windowMinimised: boolean
}

export const FORCED_COLORS_QUERY = '(forced-colors: active)'
// A 60 Hz display delivers 16.7 ms steps, so a 33 ms bar passes every second frame (30 fps).
export const MIN_FRAME_INTERVAL_MS = 33
/** The slower cadence for the rest poses that barely move (idle cost must stay under 2% of a core); a blink still lasts one or two frames. */
export const CALM_FRAME_INTERVAL_MS = 100
// A timer wakes the loop this long before a frame is due, so the main thread produces frames at the draw rate, not at the display rate.
const FRAME_LEAD_MS = 8
// From this gap up, display-rate jitter is invisible, so the timer draws itself: a requestAnimationFrame wake-up costs a lifecycle update per frame, drawn or not.
const TIMER_DRIVEN_MIN_MS = 60

/** Pure: the loop runs only when nothing hides, blurs, reduces or recolours the character. */
export function deriveLoopGate(s: Signals): LoopGateState {
  const mode: LoopMode = s.forcedColors ? 'forced-colors' : s.osReduced || s.appReduced ? 'static' : 'animated'
  const watched = s.documentVisible && s.windowFocused && s.onScreen && s.paneFocused && !s.windowMinimised
  return { animate: mode === 'animated' && watched, mode }
}

/** True when enough time has passed since the last drawn frame to draw another at the given cap. */
export function frameBudget(lastDrawMs: number | null, nowMs: number, intervalMs = MIN_FRAME_INTERVAL_MS): boolean {
  return lastDrawMs === null || nowMs - lastDrawMs >= intervalMs
}

export interface LoopGate {
  state(): LoopGateState
  /** The element the off-screen observer watches; `null` stops watching and counts it as on screen. */
  setTarget(target: Element | null): void
  setPaneFocused(focused: boolean): void
  dispose(): void
}

type Environment = Pick<Signals, 'documentVisible' | 'windowFocused' | 'osReduced' | 'appReduced' | 'forcedColors'>

// Windows parks a minimised window at -32000; WebView2 keeps reporting the page visible and focused, and fires no event.
const MINIMISED_COORDINATE = -30000
const MINIMISED_POLL_MS = 1000
function readMinimised(): boolean {
  return typeof window !== 'undefined' && window.screenX <= MINIMISED_COORDINATE && window.screenY <= MINIMISED_COORDINATE
}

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
  const signals: Signals = { ...readEnvironment(), onScreen: true, paneFocused: true, windowMinimised: readMinimised() }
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
  // No event announces a minimise, so a slow poll re-reads it; one cheap read a second is nothing next to a drawing loop.
  const minimisePoll = setInterval(() => {
    const minimised = readMinimised()
    if (minimised === signals.windowMinimised) return
    signals.windowMinimised = minimised
    publish()
  }, MINIMISED_POLL_MS)
  teardown.push(() => clearInterval(minimisePoll))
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
    dispose() {
      stopIntersection?.()
      stopIntersection = undefined
      for (const stop of teardown.splice(0)) stop()
    }
  }
}

/** Whether the character's loop may run, following every signal live and tearing all of them down on unmount. */
export function useCharacterLoopGate(target: RefObject<Element | null>, flags: { paneFocused: boolean }): LoopGateState {
  const [state, setState] = useState<LoopGateState>(() => deriveLoopGate({ ...readEnvironment(), onScreen: true, windowMinimised: readMinimised(), ...flags }))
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

  return state
}

export interface FrameLoop {
  /** Starts or stops requesting frames; stopping cancels the pending request at once. */
  setRunning(running: boolean): void
  dispose(): void
}

/**
 * A requestAnimationFrame loop held to a frame-rate cap; `draw` gets the frame time and the ms since the last draw.
 * After a draw a timer sleeps most of the gap, so frames are not requested (and the page not re-rendered) between draws.
 */
export function createFrameLoop(draw: (nowMs: number, dtMs: number) => void, intervalMs: () => number = () => MIN_FRAME_INTERVAL_MS): FrameLoop {
  let pending = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let lastDrawMs: number | null = null

  const sleep = (fromMs: number): void => {
    const gap = intervalMs()
    if (gap >= TIMER_DRIVEN_MIN_MS) {
      timer = setTimeout(() => {
        timer = undefined
        tick(performance.now())
      }, Math.max(0, gap - (performance.now() - fromMs)))
    } else {
      timer = setTimeout(() => {
        timer = undefined
        pending = requestAnimationFrame(tick)
      }, Math.max(0, gap - FRAME_LEAD_MS - (performance.now() - fromMs)))
    }
  }
  const tick = (nowMs: number): void => {
    pending = 0
    if (!running) return
    if (frameBudget(lastDrawMs, nowMs, intervalMs())) {
      draw(nowMs, lastDrawMs === null ? 0 : nowMs - lastDrawMs)
      lastDrawMs = nowMs
      sleep(nowMs)
    } else {
      pending = requestAnimationFrame(tick)
    }
  }
  const setRunning = (next: boolean): void => {
    if (next === running) return
    running = next
    if (next) {
      // After a pause the first frame draws at once; the pause is not a long frame.
      lastDrawMs = null
      pending = requestAnimationFrame(tick)
    } else {
      cancelAnimationFrame(pending)
      clearTimeout(timer)
      pending = 0
      timer = undefined
    }
  }
  return { setRunning, dispose: () => setRunning(false) }
}
