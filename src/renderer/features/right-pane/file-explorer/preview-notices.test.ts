// The repo has no jsdom, so the notice renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { InvalidUtf8Notice } from './InvalidUtf8Notice'

describe('invalid UTF-8 preview notice (FR-035)', () => {
  it('Given an invalid-utf8 file, Then it says it opened read-only and why, as an alert', () => {
    const html = renderToStaticMarkup(createElement(InvalidUtf8Notice))
    expect(html).toContain('Opened read-only')
    expect(html).toMatch(/<[^>]*role="alert"[^>]*>This file isn&#x27;t valid UTF-8, so it can&#x27;t be edited here\.</)
  })
})
