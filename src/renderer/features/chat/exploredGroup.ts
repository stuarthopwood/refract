import type { TranscriptItem } from '../../../shared/model'
import { resolveToolDisplay } from './toolDisplay'

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>

/** FR-365: the resolved tool of a call, when it is one an Explored run takes (`read`, `grep`, `glob`, `find`); a skill load is not one. */
export function exploreTool(item: ToolItem): string | undefined {
  const { entryTool } = resolveToolDisplay(item.tool, item.target)
  return entryTool === 'read' || entryTool === 'grep' || entryTool === 'glob' || entryTool === 'find' ? entryTool : undefined
}

/** FR-365: "Exploring" while any member runs, "Explored" after. */
export function exploredLabel(running: boolean): string {
  return running ? 'Exploring' : 'Explored'
}

/** FR-365: "N searches, M reads" (`grep`, `glob` and `find` are searches); a zero part is omitted. */
export function exploredSummary(items: readonly ToolItem[]): string {
  const reads = items.filter((item) => exploreTool(item) === 'read').length
  const searches = items.length - reads
  return [searches > 0 ? `${searches} ${searches === 1 ? 'search' : 'searches'}` : undefined, reads > 0 ? `${reads} ${reads === 1 ? 'read' : 'reads'}` : undefined]
    .filter(Boolean)
    .join(', ')
}
