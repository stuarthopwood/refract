// The toolbar's buttons mapped to commands (FR-043). Apart from the pane so a test can hold the map to `EDITOR_ACTIONS`
// without loading the editor view, the locked-block cards or the save path.
import { indentLess, indentMore } from '@codemirror/commands'
import {
  insertLink,
  insertTable,
  setHeading,
  toggleBold,
  toggleBulletedList,
  toggleCodeBlock,
  toggleInlineCode,
  toggleItalic,
  toggleNumberedList,
  toggleQuote,
  toggleTaskList,
  type EditorCommand
} from './commands'

/** One entry per leaf action id of `EDITOR_ACTIONS`; each is a state-to-transaction command that acts in both views. */
export const TOOLBAR_COMMANDS: Readonly<Record<string, EditorCommand>> = {
  'heading-1': setHeading(1),
  'heading-2': setHeading(2),
  'heading-3': setHeading(3),
  bold: toggleBold,
  italic: toggleItalic,
  quote: toggleQuote,
  code: toggleInlineCode,
  'code-block': toggleCodeBlock,
  link: insertLink,
  'bulleted-list': toggleBulletedList,
  'numbered-list': toggleNumberedList,
  'task-list': toggleTaskList,
  outdent: indentLess,
  indent: indentMore,
  table: insertTable
}
