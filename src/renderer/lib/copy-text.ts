// The one clipboard write behind every copy control (CopyButton, the profile menu's version row): sanitise, write with the web API, and fall back to the main-process clipboard when the web API refuses.
import type { IpcError } from '../../shared/ipc'
import { clipboardRejectionToResult, copyDecision } from './clipboard-copy-decision'
import { sanitiseForClipboard } from './clipboard-sanitise'

export type CopyOutcome = { kind: 'copied' } | { kind: 'nothing' } | { kind: 'failed'; error: IpcError }

export async function copyText(text: string): Promise<CopyOutcome> {
  const decision = copyDecision(sanitiseForClipboard(text))
  if (decision.kind === 'nothing') return { kind: 'nothing' }
  try {
    await navigator.clipboard.writeText(decision.text)
    return { kind: 'copied' }
  } catch {
    // The web clipboard API rejects when the window is not focused or the permission is refused; the IPC write has neither limit.
  }
  let result
  try {
    result = await window.refract.clipboard.writeText(decision.text)
  } catch (err) {
    result = clipboardRejectionToResult(err)
  }
  return result.ok ? { kind: 'copied' } : { kind: 'failed', error: result.error }
}
