// The repo has no DOM, so the primitives render to a string. A read-only, aria-disabled field is how locked forms stay focusable.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { Input } from './input'
import { NumberField } from './NumberField'
import { Textarea } from './textarea'

const DIMMED = ['aria-disabled:cursor-not-allowed', 'aria-disabled:bg-field-hover-bg', 'aria-disabled:opacity-50']

describe('locked text controls', () => {
  test.each([
    ['Input', () => createElement(Input, { readOnly: true, 'aria-disabled': true })],
    ['Textarea', () => createElement(Textarea, { readOnly: true, 'aria-disabled': true })],
    ['NumberField', () => createElement(NumberField, { readOnly: true, 'aria-disabled': true, value: '5' })]
  ])('Given a read-only aria-disabled %s, Then it carries the dimmed, not-allowed styles', (_name, make) => {
    const html = renderToStaticMarkup(make())
    expect(html).toContain('aria-disabled="true"')
    for (const style of DIMMED) expect(html).toContain(style)
  })
})

describe('spell check', () => {
  test.each([
    ['Input', (props: object) => createElement(Input, props)],
    ['Textarea', (props: object) => createElement(Textarea, props)]
  ])('Given a %s with no opt-out, Then spell check is on', (_name, make) => {
    expect(renderToStaticMarkup(make({}))).toContain('spellCheck="true"')
  })

  test.each([
    ['Input', (props: object) => createElement(Input, props)],
    ['Textarea', (props: object) => createElement(Textarea, props)],
    ['NumberField', (props: object) => createElement(NumberField, props)]
  ])('Given a %s with spellCheck false, Then spell check is off', (_name, make) => {
    expect(renderToStaticMarkup(make({ spellCheck: false }))).toContain('spellCheck="false"')
  })

  test('Given a NumberField, Then it never spell checks', () => {
    expect(renderToStaticMarkup(createElement(NumberField))).toContain('spellCheck="false"')
  })

  test('Given a NumberField with spellCheck forced on, Then the caller wins', () => {
    expect(renderToStaticMarkup(createElement(NumberField, { spellCheck: true }))).toContain('spellCheck="true"')
  })

  test('Given a password Input, Then spell check defaults off, and a caller can still force it', () => {
    expect(renderToStaticMarkup(createElement(Input, { type: 'password' }))).toContain('spellCheck="false"')
    expect(renderToStaticMarkup(createElement(Input, { type: 'password', spellCheck: true }))).toContain('spellCheck="true"')
  })

  test('Given a text Input, Then spell check defaults on', () => {
    expect(renderToStaticMarkup(createElement(Input, { type: 'text' }))).toContain('spellCheck="true"')
  })
})
