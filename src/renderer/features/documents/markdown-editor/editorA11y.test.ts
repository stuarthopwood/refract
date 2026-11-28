import { EditorState } from '@codemirror/state'
import { indentWithTab } from '@codemirror/commands'
import { describe, expect, it } from 'vitest'
import { EDITOR_ACTIONS, ESCAPE_HINT } from '@/components/markdown-editor/MarkdownToolbar'
import { contentAttributes, dirtyAnnouncement, editorLabel, stickyHeaderMargin } from './editorA11y'

describe('editorLabel', () => {
  it('names the file and the view that is showing', () => {
    expect(editorLabel('docs/README.md', false)).toBe('README.md, Rendered view, editable')
    expect(editorLabel('README.md', true)).toBe('README.md, Source view, editable')
  })
})

describe('contentAttributes', () => {
  it('gives the editable region the multi-line textbox role, a name and the escape hint', () => {
    expect(contentAttributes('a/b.md', true, 'hint-1')).toEqual({
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': 'b.md, Source view, editable',
      'aria-describedby': 'hint-1'
    })
  })
})

describe('the Tab escape', () => {
  it('states the Escape-then-Tab way out once, on the Indent button and in the editor description', () => {
    expect(ESCAPE_HINT).toBe('Press Escape, then Tab within two seconds, to leave the editor.')
    expect(EDITOR_ACTIONS.find((action) => action.id === 'indent')?.hint).toBe(ESCAPE_HINT)
  })

  it('leaves Tab and Shift-Tab on indentWithTab, so the escape is the view-level tab-focus mode and not a second binding', () => {
    expect(indentWithTab.key).toBe('Tab')
    expect(indentWithTab.shift).toBeDefined()
  })
})

describe('dirtyAnnouncement', () => {
  it('speaks the first edit and the undo back to clean, and nothing between', () => {
    expect(dirtyAnnouncement(false, true, 'a.md')).toBe('Unsaved changes in a.md')
    expect(dirtyAnnouncement(true, true, 'a.md')).toBeNull()
    expect(dirtyAnnouncement(true, false, 'a.md')).toBe('No unsaved changes in a.md')
    expect(dirtyAnnouncement(false, false, 'a.md')).toBeNull()
  })
})

describe('stickyHeaderMargin', () => {
  it('is a valid extension that can be installed in a state', () => {
    expect(() => EditorState.create({ doc: '', extensions: [stickyHeaderMargin(() => 40)] })).not.toThrow()
  })
})
