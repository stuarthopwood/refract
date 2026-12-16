import { describe, expect, it, vi } from 'vitest'
import { THEME_TOKENS, applyTokens } from './themeTokens'

const fakeElement = () => {
  const setProperty = vi.fn()
  return { el: { style: { setProperty } } as unknown as HTMLElement, setProperty }
}

describe('applyTokens and --accent-secondary', () => {
  it('lists the token so a custom theme may set it', () => {
    expect(THEME_TOKENS).toContain('accent-secondary')
  })

  it('leaves the token unset when the theme omits it, so the base preset value shows through', () => {
    const { el, setProperty } = fakeElement()
    const set = applyTokens(el, { primary: '#ff2d95' })
    expect(set).toEqual(['--primary'])
    expect(setProperty).not.toHaveBeenCalledWith('--accent-secondary', expect.anything())
  })

  it('applies the token when the theme sets a well-formed colour', () => {
    const { el, setProperty } = fakeElement()
    expect(applyTokens(el, { 'accent-secondary': '#33aaff' })).toEqual(['--accent-secondary'])
    expect(setProperty).toHaveBeenCalledWith('--accent-secondary', '#33aaff')
  })
})
