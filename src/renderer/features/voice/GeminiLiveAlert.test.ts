// The repo has no DOM, so the alert renders to a string.
import { createElement, createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { GeminiLiveAlert, type GeminiLiveFailure } from './GeminiLiveAlert'

const noop = () => undefined
const failure = (code: string, canUseLocal = true): GeminiLiveFailure => ({ code, message: 'backend words', canUseLocal })
const render = (value: GeminiLiveFailure): string =>
  renderToStaticMarkup(createElement(GeminiLiveAlert, { failure: value, onRetry: noop, onUseLocal: noop, onOpenSettings: noop, handoffTo: createRef<HTMLElement>() }))
// No DOM here, so drop tags by scanning rather than by regex.
const stripTags = (markup: string): string => {
  let text = ''
  let inTag = false
  for (const char of markup) {
    if (char === '<') inTag = true
    else if (char === '>' && inTag) inTag = false
    else if (!inTag) text += char
  }
  return text
}
const buttons = (html: string): string[] => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => stripTags(match[1] ?? ''))

describe('GeminiLiveAlert actions per code', () => {
  test.each(['gemini_offline', 'gemini_rate_limited'])('Given %s, Then Retry and Use local this time show', (code) => {
    expect(buttons(render(failure(code)))).toEqual(['Retry', 'Use local this time'])
  })

  test.each(['gemini_missing_key', 'gemini_invalid_key', 'gemini_voice_rejected'])('Given %s, Then Use local this time and Open Voice settings show', (code) => {
    expect(buttons(render(failure(code)))).toEqual(['Use local this time', 'Open Voice settings'])
  })

  test('Given Local Live is unavailable, Then only Open Voice settings shows', () => {
    expect(buttons(render(failure('live_local_unavailable')))).toEqual(['Open Voice settings'])
  })

  // Deliberate: the agent ending the run leaves nothing to retry or reconfigure, so the alert is the message alone.
  test('Given live_agent_gone, Then the alert renders no actions', () => {
    const html = render(failure('live_agent_gone'))
    expect(buttons(html)).toEqual([])
    expect(html).toContain('role="status"')
  })

  // A refused End leaves the run active, so Retry (a start) would be refused again and only misleads.
  test('Given a refused End, Then the message shows with no actions', () => {
    const html = render({ ...failure('internal'), retry: false })
    expect(html).toContain('backend words')
    expect(buttons(html)).toEqual([])
  })

  // The sidecar failing to launch also reports `internal`, but the start was refused, so Retry is useful.
  test('Given a refused start with internal, Then Retry shows', () => {
    expect(buttons(render(failure('internal')))).toEqual(['Retry'])
  })

  test.each(['gemini_offline', 'gemini_missing_key', 'gemini_voice_rejected'])('Given %s while local cannot start, Then Use local this time is hidden', (code) => {
    expect(render(failure(code, false))).not.toContain('Use local this time')
  })

  test('Given a refused start with an unlisted code, Then the backend message and Retry show', () => {
    const html = render(failure('recording-active'))
    expect(html).toContain('backend words')
    expect(buttons(html)).toEqual(['Retry'])
  })
})

describe('GeminiLiveAlert announcement', () => {
  test('Given a failure, Then it is a quiet status region that takes no focus, with the copy as its message', () => {
    const html = render(failure('gemini_voice_rejected'))
    expect(html).toContain('role="status"')
    expect(html).toContain('aria-live="off"')
    expect(html).not.toContain('autofocus')
    expect(html).toContain('Paid Tier 3')
  })

  test('Given a failure, Then it spans the composer row under Start and End', () => {
    expect(render(failure('gemini_offline'))).toContain('basis-full')
  })
})

describe('GeminiLiveAlert detail line', () => {
  const detailed = (detail: Partial<GeminiLiveFailure>): string => stripTags(render({ ...failure('gemini_error'), ...detail }))

  test('Given the model, status and reason, Then one line under the sentence carries all three', () => {
    const text = detailed({ model: 'gemini-live-2.5-flash', status: 1008, reason: 'Policy violation' })
    expect(text).toContain('Model gemini-live-2.5-flash, status 1008. Google said: Policy violation.')
  })

  test('Given only a status, Then the line names just that', () => {
    const text = detailed({ status: 503 })
    expect(text).toContain('Status 503.')
    expect(text).not.toContain('Model')
    expect(text).not.toContain('Google said')
  })

  test('Given no detail, Then no detail line shows', () => {
    const text = detailed({})
    expect(text).not.toMatch(/Model|[Ss]tatus \d|Google said/)
  })
})
