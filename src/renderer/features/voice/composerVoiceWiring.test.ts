import { describe, expect, it, vi } from 'vitest'
import { createComposerVoiceWiring } from './composerVoiceWiring'
import { deferred } from './deferred.test-utils'

type Phase = 'listening' | 'transcribing' | null
type Style = 'click' | 'hold'

function setup(initialStyle: Style = 'click') {
  let phase: Phase = null
  let setting: Style = initialStyle
  const start = vi.fn(async () => true)
  const stop = vi.fn()
  const cancel = vi.fn()
  const adoptStart = vi.fn()
  const wiring = createComposerVoiceWiring({ phase: () => phase, setting: () => setting, start, stop, cancel, adoptStart })
  return {
    wiring,
    start,
    stop,
    cancel,
    adoptStart,
    setPhase: (next: Phase) => void (phase = next),
    setSetting: (next: Style) => void (setting = next)
  }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await Promise.resolve()
}

describe('createComposerVoiceWiring', () => {
  it('Given click style, Then start and stop are the same toggle, so two presses start then stop once', async () => {
    const { wiring, start, stop, setPhase } = setup()
    const { onStart, onStop } = wiring.routes('click')
    expect(onStart).toBe(onStop)
    onStart()
    await settle()
    setPhase('listening')
    onStop()
    expect(start).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('Given click style and a start still pending, When pressed again, Then one stop follows the accepted start', async () => {
    const { wiring, start, stop } = setup()
    const accepted = deferred<boolean>()
    start.mockReturnValueOnce(accepted.promise)
    const { onStart, onStop } = wiring.routes('click')
    onStart()
    onStop()
    onStop()
    expect(stop).not.toHaveBeenCalled()
    accepted.resolve(true)
    await settle()
    expect(start).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('Given hold style, When pressed, Then it starts; releasing while the start is pending stops once it is accepted', async () => {
    const { wiring, start, stop } = setup('hold')
    const accepted = deferred<boolean>()
    start.mockReturnValueOnce(accepted.promise)
    const { onStart, onStop } = wiring.routes('hold')
    onStart()
    onStop()
    expect(stop).not.toHaveBeenCalled()
    accepted.resolve(true)
    await settle()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('Given hold style and a refused start, When released, Then nothing is stopped', async () => {
    const { wiring, start, stop } = setup('hold')
    start.mockResolvedValueOnce(false)
    const { onStart, onStop } = wiring.routes('hold')
    onStart()
    onStop()
    await settle()
    expect(stop).not.toHaveBeenCalled()
  })

  it('Given hold style and a confirmed recording, When the key toggles, Then it stops straight away', () => {
    const { wiring, stop, setPhase } = setup('hold')
    setPhase('listening')
    wiring.routes('hold').onStart()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('Given a start in flight, When the pointer is lost, Then the recording is cancelled once it is accepted', async () => {
    const { wiring, start, cancel } = setup('hold')
    const accepted = deferred<boolean>()
    start.mockReturnValueOnce(accepted.promise)
    wiring.routes('hold').onStart()
    wiring.onCancel()
    expect(cancel).not.toHaveBeenCalled()
    accepted.resolve(true)
    await settle()
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('Given a button start, Then the shell is handed the pending start so Esc or a blur before it resolves can cancel it', () => {
    const { wiring, start, adoptStart } = setup()
    const accepted = deferred<boolean>()
    start.mockReturnValueOnce(accepted.promise)
    wiring.routes('click').onStart()
    expect(adoptStart).toHaveBeenCalledExactlyOnceWith(accepted.promise)
  })

  it('Given a recording that began in click style, When the setting changes to hold mid-recording, Then the recording keeps click', async () => {
    const { wiring, setPhase, setSetting } = setup('click')
    wiring.routes('click').onStart()
    await settle()
    setPhase('listening')
    setSetting('hold')
    expect(wiring.styleFor('listening', 'hold')).toBe('click')
    setPhase(null)
    expect(wiring.styleFor(null, 'hold')).toBe('hold')
  })

  it('Given a recording the key chord started, When the setting changes mid-recording, Then the style seen at rest is kept', () => {
    const { wiring } = setup('click')
    wiring.observe(null, 'click')
    expect(wiring.styleFor('listening', 'hold')).toBe('click')
    wiring.observe('listening', 'hold')
    expect(wiring.styleFor('listening', 'hold')).toBe('click')
    wiring.observe(null, 'hold')
    expect(wiring.styleFor(null, 'hold')).toBe('hold')
  })
})
