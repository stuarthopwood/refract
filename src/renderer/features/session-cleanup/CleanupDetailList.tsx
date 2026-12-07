// The skipped and failed Sessions of a run, one reason per line; shared by the dialog's result and the Settings "Last cleanup" note.
import type { CleanupDetail } from './session-cleanup-model'

export function CleanupDetailList({ details }: { details: readonly CleanupDetail[] }) {
  if (details.length === 0) return null
  return (
    <ul className="list-disc pl-4 text-xs text-muted-foreground">
      {details.map((detail) => (
        <li key={detail.key}>{detail.text}</li>
      ))}
    </ul>
  )
}
