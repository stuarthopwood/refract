import type { TranscriptItem } from '../../../shared/model'

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function count(value: unknown, min: number): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= min ? value : undefined
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function globCount(details: Record<string, unknown>): string | undefined {
  const files = count(details.fileCount, 1)
  return files !== undefined && details.truncated === false ? plural(files, 'file', 'files') : undefined
}

// A truncated grep (OMP cut matches per file) gives a floor, so it reads "N+ matches" with no file count.
function grepCount(details: Record<string, unknown>): string | undefined {
  const matches = count(details.matchCount, 0)
  const files = count(details.fileCount, 0)
  if (matches === undefined || files === undefined || typeof details.truncated !== 'boolean') return undefined
  if (details.truncated) return matches > 0 ? `${matches}+ matches` : undefined
  return matches === 0 ? 'No matches' : `${plural(matches, 'match', 'matches')} in ${plural(files, 'file', 'files')}`
}

// Counted from the text, not `lineNumbers`: a ranged read's text ends in "\n", which adds a phantom last line number.
function readCount(details: Record<string, unknown>): string | undefined {
  const text = record(details.displayContent)?.text
  if (typeof text !== 'string' || text === '') return undefined
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines.length > 0 ? plural(lines.length, 'line', 'lines') : undefined
}

/** FR-362: the muted count a finished `glob`, `grep` or `read` shows, read only from result shapes captured from OMP; `find`, `write` and any other shape give nothing. */
export function toolResultCountText(item: ToolItem): string | undefined {
  if (item.status !== 'done' || item.skill) return undefined
  const details = record(item.details)
  if (!details) return undefined
  if (item.tool === 'glob') return globCount(details)
  if (item.tool === 'grep') return grepCount(details)
  if (item.tool === 'read') return readCount(details)
  return undefined
}
