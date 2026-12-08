// Shared confirm AlertDialog (extracted from MemoryTriageDialog.tsx for issue #883, so the
// "Update now" confirmation reuses it instead of hand-building a second one): a title, a
// description, Cancel, an optional confirm action and an optional secondary action between them (#1862:
// "Archive parent only"). While `busy`, Escape, the body and every button are inert.
// Focus on close is the caller's choice (`onCloseAutoFocus`; `false` lets Radix restore it), since these
// dialogs open from a plain state flag with no Trigger for Radix to return focus to.
import type { ReactNode, Ref } from 'react'
import { cn } from '@/lib/utils'
import { DialogError } from '@/components/DialogError'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'

export function ConfirmAlertDialog({
  open,
  busy,
  title,
  description,
  confirmLabel,
  busyLabel,
  cancelLabel,
  size,
  error,
  children,
  bodyLabel,
  secondaryLabel,
  confirmDisabled = false,
  confirmRef,
  cancelRef,
  onCancel,
  onSecondary,
  onConfirm,
  onCloseAutoFocus,
  tone = 'default'
}: {
  open: boolean
  busy: boolean
  title: ReactNode
  description: ReactNode
  /** Omitted for an informational dialog that only offers the cancel button (a "can't do this yet" notice). */
  confirmLabel?: string
  busyLabel?: string
  /** Defaults to "Cancel", or "Close" when there is no confirm action. */
  cancelLabel?: string
  size?: 'default' | 'sm' | 'md'
  /** An always-mounted live region under the body: announces a failure the moment it is set. */
  error?: string | null
  /** Body content between the description and the error line (a radio group, a list). */
  children?: ReactNode
  /** Names the body group for assistive tech; give one whenever `children` is a set of controls. */
  bodyLabel?: string
  /** A third action (outline) between Cancel and the confirm; shown only with `confirmLabel`. */
  secondaryLabel?: string
  /** Blocks the confirm without the busy label (a pre-check still loading). */
  confirmDisabled?: boolean
  /** Lets the caller move focus here before content that holds it is removed. */
  confirmRef?: Ref<HTMLButtonElement>
  /** Lets the caller move focus to Cancel/Close when the content that held focus is replaced. */
  cancelRef?: Ref<HTMLButtonElement>
  onCancel(): void
  onSecondary?(): void
  onConfirm?(): void
  /** Return `false` to let Radix restore focus itself; any other result means the caller moved it. The close event lets a caller cancel Radix's own restore. */
  onCloseAutoFocus(event: Event): boolean | void
  /** destructive fills the confirm button with the destructive colour (a close, a delete). */
  tone?: 'default' | 'destructive'
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next && !busy) onCancel() }}>
      <AlertDialogContent
        size={size}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault()
        }}
        onCloseAutoFocus={(event) => {
          if (onCloseAutoFocus(event) !== false) event.preventDefault()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children && (
          <div role={bodyLabel ? 'group' : undefined} aria-label={bodyLabel} className="grid gap-4">
            {children}
          </div>
        )}
        {error !== undefined && <DialogError message={error} />}
        {busyLabel && (
          <span role="status" className="sr-only">
            {busy ? busyLabel : ''}
          </span>
        )}
        <AlertDialogFooter className={cn(!confirmLabel && 'max-sm:items-end group-data-[size=sm]/alert-dialog-content:grid-cols-1 group-data-[size=sm]/alert-dialog-content:justify-items-end')}>
          <AlertDialogCancel
            ref={cancelRef}
            aria-disabled={busy}
            className="aria-disabled:opacity-50"
            onClick={(event) => {
              if (busy) {
                event.preventDefault()
                return
              }
              onCancel()
            }}
          >
            {cancelLabel ?? (confirmLabel ? 'Cancel' : 'Close')}
          </AlertDialogCancel>
          {confirmLabel && secondaryLabel && (
            <AlertDialogAction
              variant="outline"
              aria-disabled={busy}
              className="aria-disabled:opacity-50"
              onClick={(event) => {
                event.preventDefault()
                if (!busy) onSecondary?.()
              }}
            >
              {secondaryLabel}
            </AlertDialogAction>
          )}
          {confirmLabel && (
            <AlertDialogAction
              ref={confirmRef}
              variant={tone === 'destructive' ? 'destructive' : 'default'}
              aria-disabled={busy || confirmDisabled}
              className="min-w-24 aria-disabled:opacity-50"
              onClick={(event) => {
                event.preventDefault()
                if (!busy && !confirmDisabled) onConfirm?.()
              }}
            >
              {busy ? (busyLabel ?? confirmLabel) : confirmLabel}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

