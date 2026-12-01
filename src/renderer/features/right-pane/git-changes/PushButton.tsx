// Force push asks a second time because `--force-with-lease` still overwrites the remote. Push and pull request share one
// busy flag in the store, so a second click never starts a second run for the Session.
import { useId, useRef, useState } from 'react'
import type { Ref } from 'react'
import { ArrowUpToLineIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { useGitChangesStore } from '@/state'
import { pushIsInert, pushPressAction } from './push-press'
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
  const [confirming, setConfirming] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const busy = remoteAction !== undefined
  const text = { branch: header.branch, hasUpstream: header.aheadBehind !== null, ahead: header.aheadBehind?.ahead ?? 0, forceOffered, busy }

  async function runPush(forced: boolean): Promise<void> {
    const result = await useGitChangesStore.getState().push(sessionId, forced ? { forceWithLease: true } : undefined)
    // A failure is shown once, in the commit area's alert, so the confirmation closes either way.
    setConfirming(false)
    if (result.ok) useChatAreaAnnouncer.getState().announce(pushAnnouncement(header.branch, forced))
  }

  return (
    <>
      <PushButtonView
        label={pushLabel({ forceOffered, busy: remoteAction === 'push' })}
        ariaLabel={pushAriaLabel(text)}
        description={pushDescription(text)}
        busy={remoteAction === 'push'}
        inert={pushIsInert({ busy, forceOffered, header })}
        buttonRef={buttonRef}
        onPush={() => (pushPressAction(forceOffered) === 'confirm-force' ? setConfirming(true) : void runPush(false))}
      />
      <ForcePushDialog
        open={confirming}
        busy={remoteAction === 'push'}
        branch={header.branch}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void runPush(true)}
        onCloseAutoFocus={() => buttonRef.current?.focus()}
      />
    </>
  )
}
