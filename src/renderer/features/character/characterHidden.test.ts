import { afterEach, describe, expect, it, vi } from 'vitest'
import { setCharacterHidden, subscribeCharacterHidden } from './characterHidden'

describe('characterHidden', () => {
  const stops: (() => void)[] = []
  afterEach(() => {
    for (const stop of stops.splice(0)) stop()
    setCharacterHidden('s1', false)
  })
  const watch = () => {
    const listener = vi.fn()
    stops.push(subscribeCharacterHidden(listener))
    return listener
  }

  it('Given a subscriber, When a Session is hidden then restored, Then it is told after each change', () => {
    const listener = watch()
    setCharacterHidden('s1', true)
    setCharacterHidden('s1', false)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('Given a subscriber, When the state would not change, Then it is not told', () => {
    const listener = watch()
    setCharacterHidden('s1', false)
    setCharacterHidden('s1', true)
    setCharacterHidden('s1', true)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('Given an unsubscribed listener, When a Session is hidden, Then it is not told', () => {
    const listener = vi.fn()
    subscribeCharacterHidden(listener)()
    setCharacterHidden('s1', true)
    expect(listener).not.toHaveBeenCalled()
  })
})
