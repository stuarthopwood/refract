// Once the branch has a PR (the readout's, or the one just made) the button gives way to a link, so a second PR is never
// offered. The request pushes first, so the store runs it as the Session's one push-or-PR at a time.
import { useEffect, useId, useRef, useState } from 'react'
import { ExternalLink } from '@/components/ExternalLink'
import { Button } from '@/components/ui/button'
import { linkClassName } from '@/features/chat/linkStyles'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { EMPTY_READOUT_ENTRY, useGitChangesStore, useReadoutStore } from '@/state'
import { OpenPullRequestDialog } from './OpenPullRequestDialog'
import type { PullRequestForm } from './OpenPullRequestDialog'

const EMPTY_FORM: PullRequestForm = { title: '', body: '', draft: true }

interface CreatedPullRequest {
  sessionId: string
  number: number
  url: string
}

export function OpenPullRequest({ sessionId, base, disabledReason }: { sessionId: string; base: string | null; disabledReason: string | null }) {
  const readoutPullRequest = useReadoutStore((s) => (s.bySession[sessionId] ?? EMPTY_READOUT_ENTRY).readout.pullRequest ?? null)
  const busy = useGitChangesStore((s) => s.remoteActionBySession[sessionId] !== undefined)
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<PullRequestForm>(EMPTY_FORM)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<CreatedPullRequest | null>(null)
  const reasonId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const linkRef = useRef<HTMLAnchorElement>(null)
  const link = readoutPullRequest ?? (created?.sessionId === sessionId ? created : null)
  const hasLink = link !== null
  const hadLinkRef = useRef(hasLink)
  const createdHere = created?.sessionId === sessionId

  // The button or dialog that held focus unmounts when the link takes its place, which drops focus to the page. Only a link that
  // appears after mount takes focus, and only from the PR we just made or from nothing: never from a field the developer moved to.
  useEffect(() => {
    const hadLink = hadLinkRef.current
    hadLinkRef.current = hasLink
    if (hadLink || !hasLink) return
    const active = document.activeElement
    if (createdHere || !active || active === document.body) linkRef.current?.focus()
  }, [hasLink, createdHere])

  // The dialog shows a failure itself, so the commit area's copy of the same message is dismissed.
  function fail(message: string): void {
    setError(message)
    useGitChangesStore.getState().dismissActionError(sessionId)
  }

  async function openForm(): Promise<void> {
    setError(null)
    setForm(EMPTY_FORM)
    setOpen(true)
    const head = await useGitChangesStore.getState().loadHeadCommit(sessionId)
    if (head.ok) setForm((current) => (current === EMPTY_FORM ? { ...current, title: head.value.subject, body: head.value.body } : current))
    else fail(head.error.message)
  }

  async function submit(): Promise<void> {
    setError(null)
    const result = await useGitChangesStore.getState().createPullRequest(sessionId, form)
    if (!result.ok) {
      fail(result.error.message)
      return
    }
    setCreated({ sessionId, ...result.value })
    setOpen(false)
    useChatAreaAnnouncer.getState().announce(`Opened pull request ${result.value.number}`)
  }

  if (link) {
    return (
      <ExternalLink ref={linkRef} href={link.url} className={`${linkClassName} text-sm`}>
        PR #{link.number}
      </ExternalLink>
    )
  }

  return (
    <>
      <Button
        ref={buttonRef}
        type="button"
        variant="outline"
        size="sm"
        aria-disabled={disabledReason !== null || busy}
        aria-describedby={disabledReason !== null ? reasonId : undefined}
        title={disabledReason ?? undefined}
        className="aria-disabled:opacity-50"
        onClick={() => disabledReason === null && !busy && void openForm()}
      >
        Open PR
      </Button>
      {disabledReason !== null && (
        <span id={reasonId} className="sr-only">
          {disabledReason}
        </span>
      )}
      <OpenPullRequestDialog
        open={open}
        busy={busy}
        base={base}
        form={form}
        error={error}
        onChange={setForm}
        onSubmit={() => void submit()}
        onCancel={() => setOpen(false)}
        onCloseAutoFocus={() => (linkRef.current ?? buttonRef.current)?.focus()}
      />
    </>
  )
}
