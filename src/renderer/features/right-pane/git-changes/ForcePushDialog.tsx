import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'

interface ForcePushDialogProps {
  open: boolean
  busy: boolean
  branch: string
  error: string | null
  onCancel(): void
  onConfirm(): void
  onCloseAutoFocus(): boolean | void
}

/** The second confirmation before a leased force push; it never opens without one. */
export function ForcePushDialog({ open, busy, branch, error, onCancel, onConfirm, onCloseAutoFocus }: ForcePushDialogProps) {
  return (
    <ConfirmAlertDialog
      open={open}
      busy={busy}
      tone="destructive"
      title="Force push with lease?"
      description={`This replaces ${branch} on the remote with your local branch. Commits that are only on the remote are lost, unless the remote changed since your last fetch, in which case git refuses.`}
      confirmLabel="Force push (with lease)"
      busyLabel="Pushing…"
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  )
}
