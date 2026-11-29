import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DraftClearedCue } from './DraftClearedCue'

const render = (active: boolean, text: string): string => renderToStaticMarkup(createElement(DraftClearedCue, { active, text }))

describe('DraftClearedCue (#71)', () => {
  it('shows the cue while the cue is live and the composer is empty', () => {
    expect(render(true, '')).toContain('Draft cleared. Undo (Ctrl+Z)')
  })

  it('hides the cue as soon as the developer types', () => {
    // Mutation: drop the `text === ''` guard, so the cue lingers over a new draft.
    expect(render(true, 'a')).toBe('')
  })

  it('renders nothing once the cue has timed out', () => {
    expect(render(false, '')).toBe('')
  })

  it('is positioned absolutely so showing it never moves the composer', () => {
    // Mutation: drop `absolute`, which puts the line back in the flex column and pushes the box down.
    expect(render(true, '')).toMatch(/class="[^"]*\babsolute\b/)
  })
})
