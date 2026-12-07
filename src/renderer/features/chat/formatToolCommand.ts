import type { TranscriptItem } from '../../../shared/model'

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>

const ANSI_PATTERN = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g
// eslint-disable-next-line no-control-regex -- deliberately matching C0 controls/DEL/bidi overrides to strip them
const UNSAFE_CHARS_PATTERN = /[\u0000-\u0008\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g

export function sanitizeLines(raw: string): string[] {
  return raw
    .split(/\r\n|\n|\r/)
    .map((line) => line.replace(ANSI_PATTERN, '').replace(UNSAFE_CHARS_PATTERN, '').trim())
    .filter((line) => line.length > 0)
}

/** Output lines with ANSI and bidi controls stripped but indentation and blank lines kept, for a code block. */
export function sanitizeOutputLines(raw: string): string[] {
  return raw.split(/\r\n|\n|\r/).map((line) => line.replace(ANSI_PATTERN, '').replace(UNSAFE_CHARS_PATTERN, '').trimEnd())
}

function stringField(args: unknown, key: string): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const value = (args as Record<string, unknown>)[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export function commandRowText(item: ToolItem): string {
  if (item.tool === 'bash') {
    const lines = item.target.split(/\r\n|\n|\r/)
    const nonEmptyLines = lines.filter((line) => line.trim().length > 0)
    const firstNonEmptyLine = sanitizeLines(nonEmptyLines[0] ?? '')[0] ?? ''
    return `${firstNonEmptyLine}${nonEmptyLines.length > 1 ? ' …' : ''}`
  }
  if (item.tool === 'grep') {
    const pattern = sanitizeLines(item.target)[0] ?? ''
    const path = stringField(item.args, 'path')
    const sanitizedPath = path ? sanitizeLines(path)[0] : undefined
    return sanitizedPath ? `"${pattern}" ${sanitizedPath}` : `"${pattern}"`
  }
  return item.target
}

// `commandRowText` sanitises bash and grep itself; any other target (a path, a pattern) is stripped of ANSI and bidi here.
export function rowTarget(item: ToolItem): string {
  const text = commandRowText(item)
  return item.tool === 'bash' || item.tool === 'grep' ? text : (sanitizeLines(text)[0] ?? '')
}

/** The line count of a Write call's content, the way the expanded row counts it (a trailing newline ends the last line, not a new one). */
export function writeLineCount(content: string): number {
  if (content === '') return 0
  return content.split('\n').length - (content.endsWith('\n') ? 1 : 0)
}

/** The sentence a finished Write row shows once expanded; Find indexes this exact wording. */
export function wroteLinesText(count: number, path: string): string {
  return `Wrote ${count} ${count === 1 ? 'line' : 'lines'} to ${path}`
}

// The row shows the brief label, so the expanded row carries the full intent when it says more.
export function fullIntentLine(intent: string | undefined, label: string): string | undefined {
  const full = intent?.trim()
  return full && full !== label ? full : undefined
}
