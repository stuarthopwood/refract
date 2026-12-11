import type { TranscriptItem } from '../../../shared/model'
import { sanitizeOutputLines } from './formatToolCommand'

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>

/** Lines an output block shows before its own "Show all". */
export const OUTPUT_LINE_CAP = 200
/** A single output line longer than this is cut, so a minified blob cannot flood the row or the Find index. */
export const OUTPUT_LINE_MAX_CHARS = 4000
const QUIET_SUMMARY_MAX_CHARS = 200
const LINE_BREAK = /\r\n|\n|\r/g

/** The first `OUTPUT_LINE_CAP` lines of `raw`, each cut to `OUTPUT_LINE_MAX_CHARS`, taken before sanitising so a huge output is never scanned whole. */
function headLines(raw: string): string {
  const lines: string[] = []
  let start = 0
  LINE_BREAK.lastIndex = 0
  while (lines.length < OUTPUT_LINE_CAP) {
    const found = LINE_BREAK.exec(raw)
    const end = found ? found.index : raw.length
    lines.push(raw.slice(start, Math.min(end, start + OUTPUT_LINE_MAX_CHARS)))
    if (!found) break
    start = end + found[0].length
  }
  return lines.join('\n')
}

export interface ExpandedOutput {
  /** `line` is a short one-line result, `block` a code block of the output, `detail` a failure line the collapsed row already shows. */
  mode: 'line' | 'block' | 'detail'
  text: string
}

interface OutputShape {
  mode: ExpandedOutput['mode']
  /** The sanitised lines a block shows before its own "Show all"; the one result line for `line`. */
  head: string[]
}

/** Classifies the output from its first `OUTPUT_LINE_CAP` lines only, so a huge output is never scanned whole just to decide whether a row has a body. */
function outputShape(item: ToolItem): OutputShape | undefined {
  if (!item.output || item.write) return undefined
  const quietLine = item.status === 'done' && item.tool !== 'bash' && !item.output.includes('\n') && item.output.length <= QUIET_SUMMARY_MAX_CHARS
  if (quietLine) return { mode: 'line', head: [item.output] }
  // An edit's diff already shows the change, so only its one-line result is added.
  if (item.edit) return undefined
  const head = sanitizeOutputLines(headLines(item.output))
  if (head.join('\n').trim() === '') return undefined
  return { mode: item.status === 'error' && head.length === 1 ? 'detail' : 'block', head }
}

/** Cheap: whether the row shows its output, and how. */
export function outputMode(item: ToolItem): ExpandedOutput['mode'] | undefined {
  return outputShape(item)?.mode
}

/** The full output a Tool row shows once expanded; the code block caps it with its own "Show all" and copies all of it. Sanitises the whole text, so memoise per item. */
export function expandedOutput(item: ToolItem): ExpandedOutput | undefined {
  const shape = outputShape(item)
  if (!shape) return undefined
  if (shape.mode !== 'block') return { mode: shape.mode, text: shape.head.join('\n') }
  return { mode: 'block', text: sanitizeOutputLines(item.output!).join('\n') }
}

/** The output text visible by default (first `OUTPUT_LINE_CAP` lines, each cut), so Find indexes only what the developer can read without "Show all". */
export function findOutputText(item: ToolItem): string | undefined {
  const shape = outputShape(item)
  return shape && shape.mode !== 'detail' ? shape.head.join('\n') : undefined
}
