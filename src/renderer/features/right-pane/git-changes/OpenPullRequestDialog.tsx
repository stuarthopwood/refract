// Controlled by `OpenPullRequest`, which owns the request; the title starts from HEAD's subject and Draft starts on so a new PR
// never asks for review by surprise.
import { useId } from 'react'
import { DialogError } from '@/components/DialogError'
import { FieldLabel } from '@/components/FieldLabel'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { canSubmitPullRequest, isTitleBlank } from './pull-request-form'
import type { PullRequestForm } from './pull-request-form'

interface OpenPullRequestDialogProps {
  open: boolean
  /** The request is running: every control and Escape are inert, and the form stays open to show the outcome. */
  busy: boolean
  base: string | null
  form: PullRequestForm
  error: string | null
  onChange(next: PullRequestForm): void
  onSubmit(): void
  onCancel(): void
  onCloseAutoFocus(): boolean | void
}

export function OpenPullRequestDialog({ open, busy, base, form, error, onChange, onSubmit, onCancel, onCloseAutoFocus }: OpenPullRequestDialogProps) {
  const titleId = useId()
  const bodyId = useId()
  const draftId = useId()
  const draftHintId = useId()
  const blankId = useId()
  const blank = isTitleBlank(form)
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onCancel() }}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => { if (busy) event.preventDefault() }}
        onInteractOutside={(event) => { if (busy) event.preventDefault() }}
        onCloseAutoFocus={(event) => { if (onCloseAutoFocus() !== false) event.preventDefault() }}
      >
        <DialogHeader>
          <DialogTitle>Open pull request</DialogTitle>
          <DialogDescription>{base ? `Pushes this branch, then opens a pull request to ${base}.` : 'Pushes this branch, then opens a pull request.'}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (canSubmitPullRequest(form, busy)) onSubmit()
          }}
        >
          <div className="grid gap-2">
            <FieldLabel htmlFor={titleId}>Title</FieldLabel>
            <Input id={titleId} value={form.title} readOnly={busy} onChange={(event) => onChange({ ...form, title: event.target.value })} />
          </div>
          <div className="grid gap-2">
            <FieldLabel htmlFor={bodyId}>Description</FieldLabel>
            <Textarea id={bodyId} value={form.body} readOnly={busy} className="max-h-48 min-h-24 overflow-y-auto" onChange={(event) => onChange({ ...form, body: event.target.value })} />
          </div>
          <div className="flex items-start justify-between gap-4">
            <div className="grid gap-1">
              <FieldLabel htmlFor={draftId}>Draft</FieldLabel>
              <span id={draftHintId} className="text-xs text-muted-foreground">
                A draft pull request does not ask for review until you mark it ready.
              </span>
            </div>
            <Switch id={draftId} aria-describedby={draftHintId} checked={form.draft} disabled={busy} onCheckedChange={(draft) => onChange({ ...form, draft })} />
          </div>
          <DialogError message={error} />
          <span role="status" className="sr-only">
            {busy ? 'Opening pull request…' : ''}
          </span>
          <DialogFooter showCloseButton={false}>
            <Button type="button" variant="outline" aria-disabled={busy} className="aria-disabled:opacity-50" onClick={() => !busy && onCancel()}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={busy}
              aria-disabled={blank || busy}
              aria-describedby={blank ? blankId : undefined}
              className="aria-disabled:opacity-50"
              title={blank ? 'Write a title' : undefined}
            >
              Open PR
            </Button>
            {blank && (
              <span id={blankId} className="sr-only">
                Write a title
              </span>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
