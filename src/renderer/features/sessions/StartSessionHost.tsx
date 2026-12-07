import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { focusSessionPane } from '@/lib/focus'
import { TRUST_APPLIES_LINE, TRUST_FORK_LINE, TRUST_RISK_LINE } from '@/lib/project-trust'
import {
  openExistingSession,
  startSessionNow,
  startWithoutTrusting,
  trustProjectAndStart,
  useStartSessionRequestStore
} from './startSessionRequest'

/** Prompts for the cases that need a decision before a Session starts: an existing Session, a fork (#1310), or the first start in a Project not yet trusted (FR-605). */
export function StartSessionHost() {
  const pending = useStartSessionRequestStore((s) => s.pending)
  const clear = useStartSessionRequestStore((s) => s.clear)

  if (pending?.kind === 'fork') {
    return (
      <ConfirmAlertDialog
        open
        busy={false}
        size="md"
        title="Start a Session on untrusted code?"
        description={
          <>
            <span className="block">
              This pull request may come from a fork{pending.owner ? ` owned by ${pending.owner}` : ''}, not this project's GitHub repository.
            </span>
            <span className="mt-2 block">
              Its branch may contain code, commit messages, or an AGENTS.md written by someone you don't control, which an agent session would then read and could act on.
            </span>
            <span className="mt-2 block">{TRUST_RISK_LINE}</span>
            <span className="mt-2 block">{TRUST_FORK_LINE}</span>
            <span className="mt-2 block">Only continue if you trust this pull request's author.</span>
          </>
        }
        confirmLabel="Start Session without Project config"
        onCancel={clear}
        onConfirm={() => {
          const { ref } = pending
          clear()
          void startSessionNow(ref)
        }}
        onCloseAutoFocus={() => false}
      />
    )
  }

  if (pending?.kind === 'untrusted-project') {
    return (
      <ConfirmAlertDialog
        open
        busy={false}
        size="md"
        title="Trust this Project?"
        description={
          <>
            <span className="block">{TRUST_RISK_LINE}</span>
            <span className="mt-2 block">{TRUST_APPLIES_LINE}</span>
          </>
        }
        confirmLabel="Trust this Project and start Session"
        secondaryLabel="Start without trusting"
        onCancel={clear}
        onSecondary={() => {
          const request = pending
          clear()
          void startWithoutTrusting(request)
        }}
        onConfirm={() => {
          const request = pending
          clear()
          void trustProjectAndStart(request)
        }}
        onCloseAutoFocus={() => false}
      />
    )
  }

  const label = pending?.kind === 'existing' && pending.ref.kind === 'issue' ? 'issue' : 'pull request'
  return (
    <ConfirmAlertDialog
      open={pending !== null}
      busy={false}
      title="Open existing session?"
      description={`A session for this ${label} already exists: ${pending?.kind === 'existing' ? pending.existing.name : ''}.`}
      confirmLabel="Open existing session"
      onCancel={clear}
      onConfirm={() => {
        if (pending?.kind !== 'existing') return
        const { existing } = pending
        openExistingSession(existing)
        clear()
        requestAnimationFrame(() => focusSessionPane(existing.id))
      }}
      onCloseAutoFocus={() => false}
    />
  )
}