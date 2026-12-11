import { ProgressStrip } from '@/components/ProgressStrip'

/** "X of Y complete" with a thin bar under the checklist title; a checklist with no items has no bar to fill. */
export function ChecklistProgress({ complete, total }: { complete: number; total: number }) {
  const text = `${complete} of ${total} complete`
  if (total === 0) return <p className="text-xs text-muted-foreground">{text}</p>
  return <ProgressStrip thin value={complete} max={total} label={text} valueText={text} />
}
