import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorSelection, type EditorState, type Transaction } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { EDITOR_ACTIONS } from '@/components/markdown-editor/MarkdownToolbar'
import { createDocState, serializeDoc } from './serializeDoc'
import { TOOLBAR_COMMANDS } from './toolbarCommands'

function stateOf(text: string, from: number, to = from): EditorState {
  const state = createDocState(text, markdown({ base: markdownLanguage }))
  ensureSyntaxTree(state, state.doc.length, 1000)
  return state.update({ selection: EditorSelection.range(from, to) }).state
}

function run(id: string, text: string, from: number, to = from): string | null {
  let transaction: Transaction | undefined
  const command = TOOLBAR_COMMANDS[id]
  if (!command) throw new Error(`no command for ${id}`)
  command({ state: stateOf(text, from, to), dispatch: (tr) => (transaction = tr) })
  return transaction ? serializeDoc(transaction.state) : null
}

describe('TOOLBAR_COMMANDS', () => {
  it('has a command for every button and every Heading menu choice, and no strays', () => {
    const ids = EDITOR_ACTIONS.flatMap((action) => (action.menu ? action.menu.map((choice) => choice.id) : [action.id]))
    expect(Object.keys(TOOLBAR_COMMANDS).sort()).toEqual([...ids].sort())
  })

  it('sets the heading level the menu choice names', () => {
    expect(run('heading-1', 'Title', 0)).toBe('# Title')
    expect(run('heading-3', 'Title', 0)).toBe('### Title')
  })

  it('swaps one level for another instead of stacking markers', () => {
    expect(run('heading-2', '# Title', 3)).toBe('## Title')
  })

  it('indents a list line with the editor indent unit and outdents it back', () => {
    const indented = run('indent', '- item', 2)
    expect(indented).toMatch(/^\s+- item$/)
    expect(run('outdent', indented ?? '', 4)).toBe('- item')
  })

  it('wraps the selection in bold markers', () => {
    expect(run('bold', 'hello world', 6, 11)).toBe('hello **world**')
  })

  it('inserts a table skeleton', () => {
    expect(run('table', '', 0)).toMatch(/\|.*\|\n\|[-| :]+\|/)
  })
})
