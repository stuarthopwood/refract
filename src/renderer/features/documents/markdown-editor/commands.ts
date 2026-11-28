// Toolbar and shortcut commands (FR-043). Each is a pure function of the editor state that dispatches one transaction,
// so it behaves the same in the Rendered and the Source view and can be tested without a DOM.
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { EditorSelection, type ChangeSpec, type EditorState, type Line, type Transaction } from '@codemirror/state'
import type { KeyBinding } from '@codemirror/view'

export interface CommandTarget {
  state: EditorState
  dispatch: (transaction: Transaction) => void
}
export type EditorCommand = (target: CommandTarget) => boolean

const USER_EVENT = 'input.format'

// Inserted line breaks must be the document's own: `state.toText` splits on `lineSeparator`, so a bare `\n` in a CRLF file
// would stay inside one line and break the byte-for-byte save (FR-038).
function selectedLines(state: EditorState): Line[] {
  const lines = new Map<number, Line>()
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from)
    let last = state.doc.lineAt(range.to)
    if (range.to > range.from && range.to === last.from && last.number > first.number) last = state.doc.line(last.number - 1)
    for (let n = first.number; n <= last.number; n++) lines.set(state.doc.line(n).from, state.doc.line(n))
  }
  return [...lines.values()]
}

/** Wraps or unwraps the selection in `marker`; an empty selection inserts a pair with the caret between. */
function toggleInline(marker: string): EditorCommand {
  const length = marker.length
  const lone = (state: EditorState, pos: number, side: -1 | 1): boolean =>
    marker !== '*' || state.sliceDoc(side < 0 ? Math.max(0, pos - 1) : pos, side < 0 ? pos : pos + 1) !== '*'
  return ({ state, dispatch }) => {
    const spec = state.changeByRange((range) => {
      const before = state.sliceDoc(Math.max(0, range.from - length), range.from)
      const after = state.sliceDoc(range.to, Math.min(state.doc.length, range.to + length))
      if (before === marker && after === marker && lone(state, range.from - length, -1) && lone(state, range.to + length, 1)) {
        return {
          changes: [
            { from: range.from - length, to: range.from },
            { from: range.to, to: range.to + length }
          ],
          range: EditorSelection.range(range.from - length, range.to - length)
        }
      }
      const selected = state.sliceDoc(range.from, range.to)
      if (selected.length >= length * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
        return {
          changes: [
            { from: range.from, to: range.from + length },
            { from: range.to - length, to: range.to }
          ],
          range: EditorSelection.range(range.from, range.to - length * 2)
        }
      }
      return {
        changes: [
          { from: range.from, insert: marker },
          { from: range.to, insert: marker }
        ],
        range: range.empty ? EditorSelection.cursor(range.from + length) : EditorSelection.range(range.from + length, range.to + length)
      }
    })
    dispatch(state.update(spec, { scrollIntoView: true, userEvent: USER_EVENT }))
    return true
  }
}

export const toggleBold = toggleInline('**')
export const toggleItalic = toggleInline('*')
export const toggleInlineCode = toggleInline('`')

const HEADING_PREFIX = /^#{1,6}[ \t]*/

/** Sets the heading level of every selected line; the same level again turns it back into a paragraph. */
export function setHeading(level: 1 | 2 | 3): EditorCommand {
  const prefix = `${'#'.repeat(level)} `
  return ({ state, dispatch }) => {
    const lines = selectedLines(state)
    const allSame = lines.every((line) => HEADING_PREFIX.exec(line.text)?.[0].trim() === '#'.repeat(level))
    const changes: ChangeSpec[] = lines.map((line) => ({
      from: line.from,
      to: line.from + (HEADING_PREFIX.exec(line.text)?.[0].length ?? 0),
      insert: allSame ? '' : prefix
    }))
    dispatch(state.update({ changes, scrollIntoView: true, userEvent: USER_EVENT }))
    return true
  }
}

type LineKind = 'quote' | 'bullet' | 'number' | 'task' | 'none'

const TASK = /^([ \t]*)[-*+][ \t]+\[[ xX]\][ \t]+/
const BULLET = /^([ \t]*)[-*+][ \t]+/
const NUMBER = /^([ \t]*)\d+[.)][ \t]+/
const QUOTE = /^([ \t]*)>[ \t]?/

export function lineKind(text: string): LineKind {
  if (TASK.test(text)) return 'task'
  if (BULLET.test(text)) return 'bullet'
  if (NUMBER.test(text)) return 'number'
  if (QUOTE.test(text)) return 'quote'
  return 'none'
}

const MARKER_PATTERN: Record<Exclude<LineKind, 'none'>, RegExp> = { task: TASK, bullet: BULLET, number: NUMBER, quote: QUOTE }

/** Puts `kind` on every selected line, or takes it off when they all have it. Another list kind is replaced, not stacked. */
function toggleLineKind(kind: Exclude<LineKind, 'none'>, marker: (index: number) => string): EditorCommand {
  return ({ state, dispatch }) => {
    const all = selectedLines(state)
    // A blank line among several is left alone; a single blank line is where the developer is about to type.
    const lines = all.length > 1 ? all.filter((line) => line.text.trim() !== '') : all
    const remove = lines.length > 0 && lines.every((line) => lineKind(line.text) === kind)
    const changes: ChangeSpec[] = lines.map((line, index) => {
      const existing = (kind === 'quote' ? QUOTE : (['task', 'bullet', 'number'] as const).map((k) => MARKER_PATTERN[k]).find((p) => p.test(line.text)))?.exec(line.text)
      const indent = existing?.[1] ?? /^[ \t]*/.exec(line.text)?.[0] ?? ''
      return { from: line.from + indent.length, to: line.from + (existing?.[0].length ?? indent.length), insert: remove ? '' : marker(index) }
    })
    dispatch(state.update({ changes, scrollIntoView: true, userEvent: USER_EVENT }))
    return true
  }
}

export const toggleQuote = toggleLineKind('quote', () => '> ')
export const toggleBulletedList = toggleLineKind('bullet', () => '- ')
export const toggleNumberedList = toggleLineKind('number', (index) => `${index + 1}. `)
export const toggleTaskList = toggleLineKind('task', () => '- [ ] ')

/** Fences the selected lines, or removes the fences when the caret is already inside a fenced block. */
export const toggleCodeBlock: EditorCommand = ({ state, dispatch }) => {
  const lb = state.lineBreak
  const range = state.selection.main
  ensureSyntaxTree(state, state.doc.length, 100)
  const cursor = syntaxTree(state).cursorAt(range.head, -1)
  do {
    if (cursor.name !== 'FencedCode') continue
    const open = state.doc.lineAt(cursor.from)
    const close = state.doc.lineAt(cursor.to)
    const hasClose = close.number > open.number && /^\s*(```|~~~)\s*$/.test(close.text)
    const changes: ChangeSpec[] = [{ from: open.from, to: Math.min(state.doc.length, open.to + lb.length) }]
    if (hasClose) changes.push({ from: Math.max(open.to + lb.length, close.from - lb.length), to: close.to })
    dispatch(state.update({ changes, userEvent: USER_EVENT }))
    return true
  } while (cursor.parent())
  const first = state.doc.lineAt(range.from)
  const last = state.doc.lineAt(range.to)
  dispatch(
    state.update({
      changes: [
        { from: first.from, insert: `\`\`\`${lb}` },
        { from: last.to, insert: `${lb}\`\`\`` }
      ],
      scrollIntoView: true,
      userEvent: USER_EVENT
    })
  )
  return true
}

/** `[text](url)` around the selection with `url` selected; a selected URL becomes the target of an empty label. */
export const insertLink: EditorCommand = ({ state, dispatch }) => {
  const spec = state.changeByRange((range) => {
    const selected = state.sliceDoc(range.from, range.to)
    if (/^https?:\/\/\S+$/.test(selected)) {
      return { changes: [{ from: range.from, to: range.to, insert: `[](${selected})` }], range: EditorSelection.cursor(range.from + 1) }
    }
    const label = selected || 'text'
    const start = range.from + label.length + 3
    return {
      changes: [{ from: range.from, to: range.to, insert: `[${label}](url)` }],
      range: selected ? EditorSelection.range(start, start + 3) : EditorSelection.range(range.from + 1, range.from + 1 + label.length)
    }
  })
  dispatch(state.update(spec, { scrollIntoView: true, userEvent: USER_EVENT }))
  return true
}

/** A two-column skeleton after the caret's line, separated by a blank line so it parses as a table. */
export const insertTable: EditorCommand = ({ state, dispatch }) => {
  const lb = state.lineBreak
  const line = state.doc.lineAt(state.selection.main.head)
  const skeleton = ['| Column 1 | Column 2 |', '| --- | --- |', '|  |  |'].join(lb)
  const blank = line.text.trim() === ''
  const insert = blank ? skeleton : `${lb}${lb}${skeleton}`
  const at = blank ? line.from : line.to
  const start = at + insert.indexOf('Column 1')
  dispatch(state.update({ changes: { from: at, to: blank ? line.to : at, insert }, selection: EditorSelection.range(start, start + 'Column 1'.length), scrollIntoView: true, userEvent: USER_EVENT }))
  return true
}

export interface ActiveFormats {
  bold: boolean
  italic: boolean
  bulletedList: boolean
  numberedList: boolean
  taskList: boolean
}

/** What the caret sits in, read from the syntax tree, for the toolbar's `aria-pressed`. */
export function activeFormats(state: EditorState): ActiveFormats {
  const head = state.selection.main.head
  const names = new Set<string>()
  let list: 'BulletList' | 'OrderedList' | null = null
  const cursor = syntaxTree(state).cursorAt(head, -1)
  do {
    names.add(cursor.name)
    if (!list && (cursor.name === 'BulletList' || cursor.name === 'OrderedList')) list = cursor.name
  } while (cursor.parent())
  const task = list === 'BulletList' && TASK.test(state.doc.lineAt(head).text)
  return {
    bold: names.has('StrongEmphasis'),
    italic: names.has('Emphasis'),
    bulletedList: list === 'BulletList' && !task,
    numberedList: list === 'OrderedList',
    taskList: task
  }
}

/** Bold, italic and link on the usual chords, in both views (FR-043). Tab and Shift+Tab indent through `indentWithTab`. */
export const markdownShortcuts: readonly KeyBinding[] = [
  { key: 'Mod-b', run: (view) => toggleBold(view), preventDefault: true },
  { key: 'Mod-i', run: (view) => toggleItalic(view), preventDefault: true },
  { key: 'Mod-k', run: (view) => insertLink(view), preventDefault: true }
]
