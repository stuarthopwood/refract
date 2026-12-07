// No jsdom: markup is checked through renderToStaticMarkup, and the commit/revert rules through the pure
// reducer and commit plan the field is built from.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ValidatedTextField } from './ValidatedTextField'
import { draftReducer, planCommit, type Validation } from './validated-draft'

const nonEmpty = (draft: string): Validation<string> => {
  const value = draft.trim()
  return value ? { ok: true, value } : { ok: false, message: 'Enter a name.' }
}

function render(props: { value: string; hint?: string; label?: string; describedBy?: string }): string {
  return renderToStaticMarkup(createElement(ValidatedTextField, { id: 'name', validate: nonEmpty, onCommit: async () => true, ...props }))
}

const input = (html: string): string => html.match(/<input[^>]*>/)![0]

describe('ValidatedTextField markup', () => {
  it('Given a label and a hint, When rendered, Then the label is visible and the input is described by the hint', () => {
    const html = render({ value: 'Skippy', label: 'Name', hint: 'Up to 40 characters.' })
    expect(html).toContain('<label for="name" class="text-sm">Name</label>')
    expect(input(html)).toContain('aria-describedby="name-hint"')
    expect(input(html)).toContain('aria-invalid="false"')
    expect(html).not.toContain('role="status"')
  })

  it('Given an invalid stored draft, When rendered, Then a polite status error joins the description and the input is invalid', () => {
    const html = render({ value: '   ', hint: 'Up to 40 characters.', describedBy: 'extra' })
    expect(html).toContain('<span id="name-error" role="status" class="text-xs text-destructive">Enter a name.</span>')
    expect(input(html)).toContain('aria-describedby="extra name-hint name-error"')
    expect(input(html)).toContain('aria-invalid="true"')
  })

  it('Given no visible label, When rendered with an aria-label, Then the input carries it', () => {
    expect(input(render({ value: 'Skippy' }))).not.toContain('aria-label')
    expect(input(renderToStaticMarkup(createElement(ValidatedTextField, { id: 'name', value: 'x', validate: nonEmpty, onCommit: async () => true, ariaLabel: 'Agent name' })))).toContain('aria-label="Agent name"')
  })
})

describe('commit rules', () => {
  const ok = (value: string): Validation<string> => ({ ok: true, value })
  const bad: Validation<string> = { ok: false, message: 'no' }

  it('saves a changed valid value, once at a time', () => {
    expect(planCommit(ok('Skippy'), 'My Agent', false)).toEqual({ kind: 'save', value: 'Skippy' })
    expect(planCommit(ok('Skippy'), 'My Agent', true)).toEqual({ kind: 'skip' })
  })

  it('never commits an invalid draft', () => {
    expect(planCommit(bad, 'My Agent', false)).toEqual({ kind: 'skip' })
  })

  it('snaps a draft that trims to the stored value back to it instead of saving', () => {
    expect(planCommit(ok('Skippy'), 'Skippy', false)).toEqual({ kind: 'reset' })
  })
})

describe('draftReducer', () => {
  it('Escape and a rename elsewhere both replace the draft and clear a save error', () => {
    const edited = draftReducer({ draft: 'Sk', saveFailed: true }, { type: 'reset', text: 'My Agent' })
    expect(edited).toEqual({ draft: 'My Agent', saveFailed: false })
  })

  it('typing clears a save error and a failed save keeps the draft', () => {
    expect(draftReducer({ draft: 'a', saveFailed: true }, { type: 'edit', text: 'ab' })).toEqual({ draft: 'ab', saveFailed: false })
    expect(draftReducer({ draft: 'ab', saveFailed: false }, { type: 'save-failed', failed: true })).toEqual({ draft: 'ab', saveFailed: true })
  })
})
