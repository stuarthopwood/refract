import type { TranscriptItem } from '../../../shared/model'
import { sanitizeOutputLines } from './formatToolCommand'

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>

/** Lines an output block shows before its own "Show all". */
export const OUTPUT_LINE_CAP = 200
const QUIET_SUMMARY_MAX_CHARS = 200

export interface ExpandedOutput {
  /** `line` is a short one-line result, `block` a code block of the output, `detail` a failure line the collapsed row already shows. */
  mode: 'line' | 'block' | 'detail'
  text: string
}

/** The output text a Tool row shows once expanded (capped as the row caps it), so Find searches exactly what the developer can read. */
export function expandedOutput(item: ToolItem): ExpandedOutput | undefined {
  if (!item.output || item.write || item.edit) return undefined
  if (item.status === 'done' && item.tool !== 'bash' && !item.output.includes('\n') && item.output.length <= QUIET_SUMMARY_MAX_CHARS) {
    return { mode: 'line', text: item.output }
  }
  const lines = sanitizeOutputLines(item.output).slice(0, OUTPUT_LINE_CAP)
  const text = lines.join('\n')
  if (text.trim() === '') return undefined
  return { mode: item.status === 'error' && lines.length === 1 ? 'detail' : 'block', text }
}
