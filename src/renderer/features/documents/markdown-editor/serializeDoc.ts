// The only way Markdown text enters or leaves an editor (FR-038, FR-039). CodeMirror splits lines on every separator and
// joins with `\n` by default, so `doc.toString()` would rewrite a CRLF or mixed file whole. `EditorState.lineSeparator`
// makes the document keep the file's own breaks: the majority one splits lines, and a minority one stays inside a line's
// text, so joining with the majority one gives back the exact bytes.
import { EditorState, type Extension } from '@codemirror/state'

export type LineSeparator = '\r\n' | '\n' | '\r'

/** The file's most common line break; a file with no break, or an exact tie, takes `\n`. */
export function detectLineSeparator(text: string): LineSeparator {
  let crlf = 0
  let lf = 0
  let cr = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        crlf++
        i++
      } else cr++
    } else if (code === 10) lf++
  }
  if (lf >= crlf && lf >= cr) return '\n'
  return crlf >= cr ? '\r\n' : '\r'
}

/** The facet that every Markdown editor state must carry, so `serializeDoc` is lossless. */
export function lineSeparatorExtension(separator: LineSeparator): Extension {
  return EditorState.lineSeparator.of(separator)
}

/** Builds the state for a file's text with its own line separator in force. */
export function createDocState(text: string, extensions: Extension = []): EditorState {
  return EditorState.create({ doc: text, extensions: [lineSeparatorExtension(detectLineSeparator(text)), extensions] })
}

/** The one save path: the bytes to write. Never use `doc.toString()` for this. */
export function serializeDoc(state: EditorState): string {
  return state.sliceDoc(0)
}
