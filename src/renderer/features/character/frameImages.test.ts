import { describe, expect, it, vi } from 'vitest'
import type { AvatarFrameKey } from '../../../shared/ipc-avatar'
import { whenFramesSettle } from './frameImages'
import { AVATAR_FRAME_KEYS } from './types'

type Handler = () => void

/** An image whose completion the test controls; like the DOM, a `once` listener leaves after its first call. */
class FakeFrame {
  readonly listeners = new Map<Handler, boolean>()
  constructor(public complete: boolean) {}
  addEventListener(_type: 'load' | 'error', listener: Handler, options?: { once?: boolean }): void {
    this.listeners.set(listener, options?.once === true)
  }
  removeEventListener(_type: 'load' | 'error', listener: Handler): void {
    this.listeners.delete(listener)
  }
  finish(): void {
    this.complete = true
    for (const [listener, once] of [...this.listeners]) {
      if (once) this.listeners.delete(listener)
      listener()
    }
  }
}

const frames = (complete: boolean) => Object.fromEntries(AVATAR_FRAME_KEYS.map((key) => [key, new FakeFrame(complete)])) as Record<AvatarFrameKey, FakeFrame>

describe('whenFramesSettle', () => {
  it('Given every frame already complete, When watching, Then nothing is called back', () => {
    const onSettled = vi.fn()
    const images = frames(true)
    whenFramesSettle(images, onSettled)
    expect(onSettled).not.toHaveBeenCalled()
    expect(Object.values(images).every((image) => image.listeners.size === 0)).toBe(true)
  })

  it('Given a frame still loading, When it loads, Then the callback runs once and only for that frame', () => {
    const onSettled = vi.fn()
    const images = frames(true)
    images.working.complete = false
    whenFramesSettle(images, onSettled)
    images.working.finish()
    images.working.finish()
    expect(onSettled).toHaveBeenCalledTimes(1)
  })

  it('Given every frame loading, When each loads, Then the callback runs once per frame', () => {
    const onSettled = vi.fn()
    const images = frames(false)
    whenFramesSettle(images, onSettled)
    for (const image of Object.values(images)) image.finish()
    expect(onSettled).toHaveBeenCalledTimes(AVATAR_FRAME_KEYS.length)
  })

  it('Given the watch is stopped, When a frame loads afterwards, Then nothing is called back and no listener remains', () => {
    const onSettled = vi.fn()
    const images = frames(false)
    const stop = whenFramesSettle(images, onSettled)
    stop()
    expect(Object.values(images).every((image) => image.listeners.size === 0)).toBe(true)
    images.idle.finish()
    expect(onSettled).not.toHaveBeenCalled()
  })
})
