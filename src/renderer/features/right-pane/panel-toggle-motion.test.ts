import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelSize } from 'react-resizable-panels'
import {
  createSettledToggleGate,
  animatePanelToggle,
  deferResizeWhilePanelToggles,
  onPanelToggleMotionEnd,
  type PanelResizeHandler
} from './panel-toggle-motion'

interface FakeRoot {
  attributes: Set<string>
  isConnected: boolean
  setAttribute: (name: string) => void
  removeAttribute: (name: string) => void
}

function fakeRoot(): FakeRoot {
  const attributes = new Set<string>()
  return {
    attributes,
    isConnected: true,
    setAttribute: (name) => attributes.add(name),
    removeAttribute: (name) => attributes.delete(name)
  }
}

const size = (inPixels: number): PanelSize => ({ asPercentage: 0, inPixels })

describe('panel toggle motion', () => {
  let root: FakeRoot | null

  beforeEach(() => {
    vi.useFakeTimers()
    root = fakeRoot()
    vi.stubGlobal('document', { querySelector: () => root })
    vi.stubGlobal('window', {
      setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
      clearTimeout: (id: number) => clearTimeout(id)
    })
  })

  afterEach(() => {
    vi.runAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('Given a second toggle at 100ms, Then the attribute lasts 220ms from the second toggle', () => {
    animatePanelToggle()
    vi.advanceTimersByTime(100)
    animatePanelToggle()
    vi.advanceTimersByTime(219)
    expect(root?.attributes.has('data-panel-toggling')).toBe(true)
    vi.advanceTimersByTime(1)
    expect(root?.attributes.has('data-panel-toggling')).toBe(false)
  })

  it('Given no panel group is mounted, Then toggling does nothing', () => {
    root = null
    const flushed = vi.fn()
    const off = onPanelToggleMotionEnd(flushed)
    expect(() => animatePanelToggle()).not.toThrow()
    vi.advanceTimersByTime(500)
    expect(flushed).not.toHaveBeenCalled()
    off()
  })

  it('Given the group unmounts mid-window, Then nothing is synced against it', () => {
    const flushed = vi.fn()
    const off = onPanelToggleMotionEnd(flushed)
    animatePanelToggle()
    root!.isConnected = false
    vi.advanceTimersByTime(220)
    expect(flushed).not.toHaveBeenCalled()
    expect(root?.attributes.has('data-panel-toggling')).toBe(true)
    off()
  })

  it('Given a group that has not settled under the key, Then the gate does not animate', () => {
    const gate = createSettledToggleGate()
    gate.animate('chat|false')
    expect(root?.attributes.has('data-panel-toggling')).toBe(false)
    gate.settle('chat|false')
    gate.animate('settings|false')
    expect(root?.attributes.has('data-panel-toggling')).toBe(false)
    gate.animate('chat|false')
    expect(root?.attributes.has('data-panel-toggling')).toBe(true)
  })

  describe('deferResizeWhilePanelToggles', () => {
    function setup() {
      const handler = vi.fn<PanelResizeHandler>()
      const deferred = deferResizeWhilePanelToggles(handler)
      const off = onPanelToggleMotionEnd(deferred.flush)
      return { handler, deferred, off }
    }

    it('Given a toggle window, Then per-frame reports are skipped and the last syncs once against the pre-toggle size', () => {
      const { handler, deferred, off } = setup()
      deferred.onResize(size(320), 'right', undefined)
      handler.mockClear()

      animatePanelToggle()
      deferred.onResize(size(250), 'right', size(320))
      deferred.onResize(size(120), 'right', size(250))
      deferred.onResize(size(0), 'right', size(120))
      expect(handler).not.toHaveBeenCalled()

      vi.advanceTimersByTime(220)
      expect(handler).toHaveBeenCalledTimes(1)
      expect(handler).toHaveBeenCalledWith(size(0), 'right', size(320))
      off()
    })

    it('Given a drag outside any window, Then every report passes through unchanged', () => {
      const { handler, deferred, off } = setup()
      deferred.onResize(size(300), 'right', size(290))
      deferred.onResize(size(310), 'right', size(300))
      expect(handler.mock.calls).toEqual([
        [size(300), 'right', size(290)],
        [size(310), 'right', size(300)]
      ])
      off()
    })

    it('Given a window that saw no report, Then the end syncs nothing', () => {
      const { handler, deferred, off } = setup()
      animatePanelToggle()
      vi.advanceTimersByTime(220)
      expect(handler).not.toHaveBeenCalled()
      off()
    })

    it('Given a report after the window closed, Then it is applied directly and the flushed size is its predecessor', () => {
      const { handler, deferred, off } = setup()
      animatePanelToggle()
      deferred.onResize(size(3), 'right', size(40))
      vi.advanceTimersByTime(220)
      handler.mockClear()
      deferred.onResize(size(0), 'right', size(3))
      expect(handler).toHaveBeenCalledWith(size(0), 'right', size(3))
      vi.advanceTimersByTime(220)
      expect(handler).toHaveBeenCalledTimes(1)
      off()
    })
  })
})
