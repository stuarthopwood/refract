// Pure wording for the commit box's Generate control: what it says while it runs, in the notice after, and to a screen reader.
import type { CommitGeneration } from '@/state/git-changes-store'

/** `about 12 KB`: the size is an approximation of what left the machine, not an exact count. */
export function formatApproxSize(bytes: number): string {
  if (bytes < 1024) return `${Math.max(bytes, 0)} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}

export const UNKNOWN_MODEL_LABEL = 'the default model'

export function runningText(model: string | null): string {
  return `Generating with ${model ?? UNKNOWN_MODEL_LABEL}…`
}

type DoneGeneration = Extract<CommitGeneration, { status: 'done' }>

/** The sentence kept under the fields after a run: model, size, a cut diff and every skipped secret file. */
export function doneText(done: DoneGeneration): string {
  const parts = [`Generated with ${done.model}, about ${formatApproxSize(done.bytesSent)} sent.`]
  if (done.truncated) parts.push('The diff was too large, so it was cut.')
  return parts.join(' ')
}

export const SKIPPED_PREFIX = 'Left out because they look like secrets:'

export function skippedText(skipped: readonly string[]): string {
  return `${SKIPPED_PREFIX} ${skipped.join(', ')}`
}

const ANNOUNCED_SKIPPED_LIMIT = 5

/** The skipped paths for speech: a long list would bury the result, so it stops after a few. */
function spokenSkipped(skipped: readonly string[]): string {
  const shown = skipped.slice(0, ANNOUNCED_SKIPPED_LIMIT).join(', ')
  const more = skipped.length - ANNOUNCED_SKIPPED_LIMIT
  return more > 0 ? `${shown}, and ${more} more` : shown
}

export function generatedAnnouncement(done: DoneGeneration): string {
  const count = done.skipped.length
  const skipped = count > 0 ? ` ${count} secret ${count === 1 ? 'file was' : 'files were'} left out. Skipped: ${spokenSkipped(done.skipped)}.` : ''
  return `Commit message generated. ${doneText(done)}${skipped}`
}

/** Why Generate cannot run right now, or null. Same wording style as Commit's own reason. */
export function generateDisabledReason(input: { hasSnapshot: boolean; changeCount: number; committing: boolean }): string | null {
  if (!input.hasSnapshot) return 'Git status unavailable'
  if (input.changeCount === 0) return 'No changes to describe'
  if (input.committing) return 'Committing'
  return null
}
