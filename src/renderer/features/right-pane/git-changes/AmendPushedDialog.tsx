import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'

interface AmendPushedDialogProps {
  open: boolean
  busy: boolean
  branch: string
  error: string | null
  onCancel(): void
  onConfirm(): void
  onCloseAutoFocus(): boolean | void
}

/** Shown only when HEAD is already on the remote: the amend rewrites it, so the next push needs a force push. */
export function AmendPushedDialog({ open, busy, branch, error, onCancel, onConfirm, onCloseAutoFocus }: AmendPushedDialogProps) {
  return (
    <ConfirmAlertDialog
      open={open}
      busy={busy}
      title="Amend a pushed commit?"
      description={`The last commit on ${branch} is already on the remote. Amending rewrites it, so the next push needs a force push.`}
      confirmLabel="Amend commit"
      busyLabel="Amending…"
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  )
}
