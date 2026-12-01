// #1061 (FR-483, FR-487): **Push** in the Git changes header, beside the ahead count. It is enabled only while the branch
// is ahead or has no upstream; after a rejected push (or an amend of a pushed commit) it becomes **Force push**, which
// asks again before it runs `--force-with-lease`. One push or pull request runs at a time per Session.
import { useId, useRef, useState } from 'react'
import type { Ref } from 'react'
import { ArrowUpToLineIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { useGitChangesStore } from '@/state'
import { canPush } from '@/state/git-changes-store'
import type { GitChangesHeader } from '../../../../shared/model'
import { ForcePushDialog } from './ForcePushDialog'
import { pushAnnouncement, pushAriaLabel, pushDescription, pushLabel } from './push-text'

interface PushButtonViewProps {
  label: string
  ariaLabel: string
  description: string
  busy: boolean
  inert: boolean
  onPush: () => void
  buttonRef?: Ref<HTMLButtonElement>
}

/** Presentational half. An inert button stays focusable (`aria-disabled`) so its reason is reachable, like Pull. */
export function PushButtonView({ label, ariaLabel, description, busy, inert, onPush, buttonRef }: PushButtonViewProps) {
  const descriptionId = useId()
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            ref={buttonRef}
            type="button"
            variant="outline"
            size="xs"
            className="aria-disabled:opacity-50"
            loading={busy}
            aria-label={busy ? undefined : ariaLabel}
            aria-disabled={inert || undefined}
            aria-describedby={descriptionId}
            onClick={inert ? undefined : onPush}
          >
            {!busy && <ArrowUpToLineIcon aria-hidden />}
            {label}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{description}</TooltipContent>
      </Tooltip>
      <span id={descriptionId} className="sr-only">
        {description}
      </span>
    </>
  )
}

export function PushButton({ sessionId, header }: { sessionId: string; header: GitChangesHeader }) {
  const remoteAction = useGitChangesStore((s) => s.remoteActionBySession[sessionId])
  const forceOffered = useGitChangesStore((s) => s.forcePushOfferBySession[sessionId] === true)
  const actionError = useGitChangesStore((s) => s.bySession[sessionId]?.actionError ?? null)
  const [confirming, setConfirming] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const busy = remoteAction !== undefined
  const text = { branch: header.branch, hasUpstream: header.aheadBehind !== null, ahead: header.aheadBehind?.ahead ?? 0, forceOffered, busy }

  async function runPush(forced: boolean): Promise<void> {
    const result = await useGitChangesStore.getState().push(sessionId, forced ? { forceWithLease: true } : undefined)
    if (!result.ok) return
    setConfirming(false)
    useChatAreaAnnouncer.getState().announce(pushAnnouncement(header.branch, forced))
  }

  return (
    <>
      <PushButtonView
        label={pushLabel({ forceOffered, busy: remoteAction === 'push' })}
        ariaLabel={pushAriaLabel(text)}
        description={pushDescription(text)}
        busy={remoteAction === 'push'}
        inert={busy || (!forceOffered && !canPush(header))}
        buttonRef={buttonRef}
        onPush={() => (forceOffered ? setConfirming(true) : void runPush(false))}
      />
      <ForcePushDialog
        open={confirming}
        busy={remoteAction === 'push'}
        branch={header.branch}
        error={actionError}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void runPush(true)}
        onCloseAutoFocus={() => buttonRef.current?.focus()}
      />
    </>
  )
}
