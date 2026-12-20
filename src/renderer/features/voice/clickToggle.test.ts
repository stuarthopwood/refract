import { describe, expect, it, vi } from 'vitest'
import { createClickToggle } from './clickToggle'
import { deferred } from './deferred.test-utils'

type Phase = 'listening' | 'transcribing' | null

function setup(initial: Phase = null) {
  let phase: Phase = initial
  const start = vi.fn(async () => true)
  const stop = vi.fn()
  const toggle = createClickToggle({ start, stop, phase: () => phase })
  return { toggle, start, stop, setPhase: (next: Phase) => void (phase = next) }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await Promise.resolve()
}

describe('createClickToggle', () => {
  it('Given nothing is recording, When toggled, Then it starts', () => {
    const { toggle, start, stop } = setup()
    toggle()
    expect(start).toHaveBeenCalledTimes(1)
    expect(stop).not.toHaveBeenCalled()
  })

  it('Given a confirmed recording, When toggled, Then it stops at once', async () => {
    const { toggle, start, stop, setPhase } = setup()
    toggle()
    await settle()
    setPhase('listening')
    toggle()
    expect(stop).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('Given the start is pending, When toggled again, Then the stop waits for the start and no second recording starts', async () => {
    const { toggle, start, stop } = setup()
    const accepted = deferred<boolean>()
    start.mockReturnValueOnce(accepted.promise)
    toggle()
    toggle()
    toggle()
    await settle()
    expect(stop).not.toHaveBeenCalled()
    accepted.resolve(true)
    await settle()
    expect(start).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('Given the pending start is refused, When toggled again meanwhile, Then nothing is stopped and a later toggle can retry', async () => {
    const { toggle, start, stop } = setup()
    const accepted = deferred<boolean>()
    start.mockReturnValueOnce(accepted.promise)
    toggle()
    toggle()
    accepted.resolve(false)
    await settle()
    expect(stop).not.toHaveBeenCalled()
    toggle()
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('Given the recording is transcribing, When toggled, Then it is ignored', () => {
    const { toggle, start, stop } = setup('transcribing')
    toggle()
    expect(start).not.toHaveBeenCalled()
    expect(stop).not.toHaveBeenCalled()
  })

  it('Given a stop is already queued behind the start, When the phase turns listening and it is toggled, Then there is still one stop', async () => {
    const { toggle, start, stop, setPhase } = setup()
    const accepted = deferred<boolean>()
    start.mockReturnValueOnce(accepted.promise)
    toggle()
    toggle()
    setPhase('listening')
    toggle()
    accepted.resolve(true)
    await settle()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('Given the recording went listening then transcribing while the start still shows pending, When toggled, Then nothing is queued or stopped', async () => {
    const { toggle, start, stop, setPhase } = setup()
    const accepted = deferred<boolean>()
    start.mockReturnValueOnce(accepted.promise)
    toggle()
    setPhase('listening')
    setPhase('transcribing')
    toggle()
    accepted.resolve(true)
    await settle()
    expect(stop).not.toHaveBeenCalled()
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('Given the start rejects after a press queued a stop, Then no stop is sent and a later toggle starts again', async () => {
    const { toggle, start, stop } = setup()
    const accepted = deferred<boolean>()
    start.mockReturnValueOnce(accepted.promise)
    toggle()
    toggle()
    accepted.reject(new Error('ipc down'))
    await settle()
    expect(stop).not.toHaveBeenCalled()
    toggle()
    expect(start).toHaveBeenCalledTimes(2)
  })
})
