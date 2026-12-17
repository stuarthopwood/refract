import { describe, expect, it, test } from 'vitest'
import { failureDetailLine, geminiErrorText, geminiFailureAnnouncement } from './gemini-voice-text'

describe('geminiErrorText', () => {
  it.each([
    ['gemini_custom_voice_unavailable', 'Custom voices need a paid Gemini API tier (Tier 1 or higher for text to speech).'],
    ['gemini_sidecar_outdated', 'The voice component is out of date. Reinstall Refract.'],
    ['gemini_missing_key', 'Add a Gemini API key in Settings.']
  ] as const)('%s_reads_as_the_contract_sentence_not_the_backend_message', (code, text) => {
    expect(geminiErrorText({ code, message: 'raw backend detail' })).toBe(text)
  })

  it('an_unknown_voice_id_shows_the_backend_message_that_names_it', () => {
    expect(geminiErrorText({ code: 'invalid-argument', message: 'Google has no voice with this ID.' })).toBe('Google has no voice with this ID.')
  })
})

describe('geminiErrorText for Live codes', () => {
  test.each([
    ['gemini_missing_key', 'Add a Gemini API key in Settings.'],
    ['gemini_invalid_key', 'Google rejected the Gemini API key.'],
    ['gemini_offline', 'Could not reach Google. Check your connection.'],
    ['gemini_rate_limited', 'Gemini is rate limited or out of quota.']
  ])('Given %s, Then the existing sentence is reused', (code, text) => {
    expect(geminiErrorText({ code, message: 'backend words' } as never)).toBe(text)
  })

  test('Given a rejected voice, Then the copy names Paid Tier 3 and what to do', () => {
    const text = geminiErrorText({ code: 'gemini_voice_rejected', message: 'backend words' } as never)
    expect(text).toContain('Paid Tier 3')
    expect(text).toContain('Pick another voice')
  })

  test('Given Local Live is unavailable, Then the copy says so and points at a Gemini key in Voice settings', () => {
    expect(geminiErrorText({ code: 'live_local_unavailable', message: 'backend words' } as never)).toBe("Local Live isn't available yet. Add a Gemini key in Voice settings.")
  })
  test('Given the Personal Agent stopped, Then the copy says Live ended', () => {
    expect(geminiErrorText({ code: 'live_agent_gone', message: 'backend words' } as never)).toBe('Live conversation ended because the Personal Agent stopped.')
  })

  test('Given a code outside the table, Then the backend message shows', () => {
    expect(geminiErrorText({ code: 'recording-active', message: 'A recording is active.' } as never)).toBe('A recording is active.')
  })
})

describe('failureDetailLine', () => {
  test.each([
    [{ model: 'gemini-2.5-flash', status: 429, reason: 'Quota exceeded.' }, 'Model gemini-2.5-flash, status 429. Google said: Quota exceeded.'],
    [{ model: 'gemini-2.5-flash', status: 503 }, 'Model gemini-2.5-flash, status 503.'],
    [{ status: 500, reason: 'Internal error' }, 'Status 500. Google said: Internal error.'],
    [{ model: 'gemini-2.5-flash' }, 'Model gemini-2.5-flash.'],
    [{ reason: 'API key not valid' }, 'Google said: API key not valid.']
  ])('Given %j, Then the line reads %s', (detail, line) => {
    expect(failureDetailLine(detail)).toBe(line)
  })

  test('Given a status of 0 or an empty reason, Then 0 still shows and the empty reason is left out', () => {
    expect(failureDetailLine({ status: 0, reason: '' })).toBe('Status 0.')
  })

  test('Given no detail, Then there is no line', () => {
    expect(failureDetailLine({})).toBeNull()
  })
})

describe('geminiFailureAnnouncement', () => {
  test('Given a code and its detail, Then the copy is followed by the detail line', () => {
    expect(geminiFailureAnnouncement({ code: 'gemini_offline', message: 'x', status: 503 })).toBe(`${geminiErrorText({ code: 'gemini_offline', message: 'x' })} Status 503.`)
  })

  test('Given no detail, Then it is the copy alone', () => {
    expect(geminiFailureAnnouncement({ code: 'gemini_missing_key', message: 'x' })).toBe('Add a Gemini API key in Settings.')
  })
})
