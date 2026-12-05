// The repo has no DOM, so the view renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ComposerVoiceView, type ComposerVoiceViewProps } from './ComposerVoice'
import { formatElapsed } from './ListeningStatus'
import { micClickAction, micKeyAction } from './MicButton'
import { chordDisplay } from './voiceChord'

// A closed Radix tooltip renders no content, so its text is made visible to assert the chord keys.
vi.mock('@/components/ui/tooltip', () => {
  const passthrough = ({ children }: { children?: unknown }) => children
  return { TooltipProvider: passthrough, Tooltip: passthrough, TooltipTrigger: passthrough, TooltipContent: passthrough }
})

const noop = () => undefined
const base: ComposerVoiceViewProps = {
  enabled: true,
  chord: ['Ctrl', 'Shift', 'Space'],
  phase: null,
  elapsedMs: 0,
  motionReduced: false,
  errorCode: null,
  downloadPercent: null,
  onStart: noop,
  onStop: noop,
  onCancel: noop,
  onErrorAction: noop
}
const render = (props: Partial<ComposerVoiceViewProps> = {}): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ComposerVoiceView, { ...base, ...props })))

const key = (init: Partial<Pick<KeyboardEvent, 'key' | 'repeat' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>>) => ({
  key: ' ',
  repeat: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...init
})

describe('ComposerVoiceView', () => {
  test('Given voice is off, Then nothing renders', () => {
    expect(render({ enabled: false })).toBe('')
  })

  test('Given voice is on, Then the Dictate button is present and not pressed', () => {
    const html = render()
    expect(html).toContain('aria-label="Dictate"')
    expect(html).toContain('aria-pressed="false"')
    expect(html).not.toContain('data-voice-status')
  })

  test('Given a rebound chord, Then the tooltip shows its printed keys and the attribute names them', () => {
    const html = render({ chord: chordDisplay('Ctrl+Alt+KeyD') })
    expect([...html.matchAll(/<kbd[^>]*>([^<]*)<\/kbd>/g)].map((match) => match[1])).toEqual(['Ctrl', 'Alt', 'D'])
    expect(html).toContain('aria-keyshortcuts="Control+Alt+D"')
  })

  test('Given a recording on this composer, Then the button is pressed and the clock shows', () => {
    const html = render({ phase: 'listening', elapsedMs: 7000 })
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('Listening')
    expect(html).toContain('0:07')
  })

  test('Given transcribing, Then the button is not pressed and the status says so', () => {
    const html = render({ phase: 'transcribing' })
    expect(html).toContain('Transcribing')
    expect(html).toContain('aria-pressed="false"')
  })

  test('Given reduced motion, Then the pulse class is gone', () => {
    expect(render({ phase: 'listening' })).toContain('animate-pulse')
    expect(render({ phase: 'listening', motionReduced: true })).not.toContain('animate-pulse')
  })

  test('Given a retryable error, Then the message and a Retry button show', () => {
    const html = render({ errorCode: 'mic_silent' })
    expect(html).toContain('role="alert"')
    expect(html).toContain('Let desktop apps access your microphone')
    expect(html).toContain('Retry')
  })

  test('Given a missing model, Then the error offers the download instead of Retry', () => {
    const html = render({ errorCode: 'model_missing' })
    expect(html).toContain('Download model')
    expect(html).not.toContain('>Retry<')
  })

  test('Given a download in progress, Then the percent shows', () => {
    expect(render({ downloadPercent: 40 })).toContain('Downloading voice model 40%')
  })
})

describe('formatElapsed', () => {
  test('Given elapsed times, Then it formats m:ss and caps at 2:00', () => {
    expect(formatElapsed(7000)).toBe('0:07')
    expect(formatElapsed(65_000)).toBe('1:05')
    expect(formatElapsed(500_000)).toBe('2:00')
    expect(formatElapsed(-5)).toBe('0:00')
  })
})

describe('micKeyAction', () => {
  test('Given Space pressed twice, Then it starts then stops', () => {
    expect(micKeyAction(key({}), false)).toBe('start')
    expect(micKeyAction(key({ key: 'Enter' }), true)).toBe('stop')
  })

  test('Given a held or modified key or another key, Then nothing happens', () => {
    expect(micKeyAction(key({ repeat: true }), false)).toBeNull()
    expect(micKeyAction(key({ ctrlKey: true }), false)).toBeNull()
    expect(micKeyAction(key({ key: 'a' }), false)).toBeNull()
  })
})

describe('micClickAction', () => {
  test('Given a synthetic click, Then it toggles', () => {
    expect(micClickAction(0, false)).toBe('start')
    expect(micClickAction(0, true)).toBe('stop')
  })

  test('Given a real pointer click, Then it does nothing because the pointer path already ran', () => {
    expect(micClickAction(1, false)).toBeNull()
    expect(micClickAction(2, true)).toBeNull()
  })
})
