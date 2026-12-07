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

/** The output text a Tool row shows once expanded (capped as the row caps it), so Find searches exactly what the developer can read. */
export function expandedOutput(item: ToolItem): ExpandedOutput | undefined {
  if (!item.output || item.write) return undefined
  const quietLine = item.status === 'done' && item.tool !== 'bash' && !item.output.includes('\n') && item.output.length <= QUIET_SUMMARY_MAX_CHARS
  if (quietLine) return { mode: 'line', text: item.output }
  // An edit's diff already shows the change, so only its one-line result is added.
  if (item.edit) return undefined
  const lines = sanitizeOutputLines(headLines(item.output))
  const text = lines.join('\n')
  if (text.trim() === '') return undefined
  return { mode: item.status === 'error' && lines.length === 1 ? 'detail' : 'block', text }
}
