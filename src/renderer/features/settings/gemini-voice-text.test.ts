import { describe, expect, test } from 'vitest'
import { geminiErrorText } from './gemini-voice-text'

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
