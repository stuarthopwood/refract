// The Status line's "Long conversation" readout and the pane banner repeating the offer (an entry
// in the composer banner slot), both with a real Hand off button. State is stated in text, not
// colour. The screen-reader announcement is one visually hidden `role="status"` whose text only
// changes when a threshold (300, 500) is crossed upward while mounted, so it is spoken once per
// threshold per Conversation, never per call and never on load; Hand off progress is announced
// through a second polite status.
import { useEffect, useRef, useState } from 'react'
import type { ComposerBanner } from './composerBanners'
import { Button } from '@/components/ui/button'
import { ARIA_DISABLED_DIM_CLASS } from '@/components/ui/disabled-classes'
import { focusSessionPane } from '@/lib/focus'
import { useSessionsStore, useSettingsStore } from '@/state'
import { useTokenGuardCallsStore } from '@/state/token-guard-calls-store'
import {
  LONG_CONVERSATION_BANNER_CALLS,
  LONG_CONVERSATION_BANNER_REPEAT,
  LONG_CONVERSATION_CALLS
} from '../../../shared/tokenGuard'
import { ReadoutItem } from './readout/ReadoutItem'

function useHandOff(sessionId: string) {
  const status = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status)
  const handingOff = useTokenGuardCallsStore((s) => s.handingOff[sessionId] ?? false)
  const idle = status === 'idle'
  const disabled = handingOff || !idle
  return {
    disabled,
    reason: handingOff ? 'Handing off…' : idle ? null : 'Available when the Session is idle',
    // aria-disabled keeps the button focusable, so the guard lives here instead of `disabled`.
    run: () => {
      if (disabled) return
      void useTokenGuardCallsStore
        .getState()
        .handOff(sessionId)
        .then((ok) => {
          if (ok) focusSessionPane(sessionId)
        })
    }
  }
}

export function announcementFor(calls: number): string {
  if (calls >= LONG_CONVERSATION_BANNER_CALLS) {
    return `Very long conversation, over ${LONG_CONVERSATION_BANNER_CALLS} model calls. Hand off to continue in a fresh conversation.`
  }
  return `Long conversation, over ${LONG_CONVERSATION_CALLS} model calls. You can hand off to a fresh conversation.`
}

/** True when `calls` moved up across the 300 or 500 threshold since `was`. */
export function crossedThreshold(was: number, calls: number): boolean {
  return [LONG_CONVERSATION_CALLS, LONG_CONVERSATION_BANNER_CALLS].some((t) => was < t && calls >= t)
}

// Text for the polite status: set only when a threshold is crossed upward after the first count
// arrived, so reopening a Session that is already past one stays silent.
function useThresholdAnnouncement(sessionId: string, calls: number | undefined): string {
  const previous = useRef<{ sessionId: string; calls: number | undefined }>({ sessionId, calls })
  const [text, setText] = useState('')
  useEffect(() => {
    const before = previous.current
    previous.current = { sessionId, calls }
    if (before.sessionId !== sessionId) {
      setText('')
      return
    }
    if (before.calls === undefined || calls === undefined) return
    const was = before.calls
    if (crossedThreshold(was, calls)) {
      setText(announcementFor(calls))
    } else if (calls < was) {
      setText('')
    }
  }, [sessionId, calls])
  return text
}

export function LongConversationChip({ sessionId }: { sessionId: string }) {
  const entryCalls = useTokenGuardCallsStore((s) => s.bySession[sessionId]?.calls)
  const notice = useTokenGuardCallsStore((s) => s.handoffNotice[sessionId] ?? '')
  const handOff = useHandOff(sessionId)
  const calls = entryCalls ?? 0
  const announcement = useThresholdAnnouncement(sessionId, entryCalls)
  const reasonId = `long-conversation-chip-reason-${sessionId}`
  return (
    <>
      <span role="status" className="sr-only">
        {announcement}
      </span>
      <span role="status" className="sr-only">
        {notice}
      </span>
      {calls >= LONG_CONVERSATION_CALLS && (
        <ReadoutItem>
          <span>{`Long conversation, ${calls} calls`}</span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-disabled={handOff.disabled}
            aria-describedby={handOff.reason ? reasonId : undefined}
            className={ARIA_DISABLED_DIM_CLASS}
            onClick={handOff.run}
          >
            Hand off
          </Button>
          {handOff.reason && <span id={reasonId}>{handOff.reason}</span>}
        </ReadoutItem>
      )}
    </>
  )
}

export interface LongConversationState {
  calls: number
  dismissedAt: number | null
  error: string | null
  /** The Settings switch Automatic handoff; off keeps the manual copy and buttons. */
  autoHandoff: boolean
  /** An automatic attempt failed in this Conversation, so it stands down. */
  stoodDown: boolean
  /** A stopped Session cannot hand off, so the failure banner offers only Dismiss. */
  sessionStopped: boolean
  handOff: { disabled: boolean; reason: string | null; run: () => void }
  reasonId: string
  onDismissError: () => void
  onDismissBanner: () => void
}

const reasonText = (reason: string): string => ` ${reason}${reason.endsWith('…') ? '' : '.'}`

const endsSentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`)

const AUTO_ON_DETAIL = 'Automatic handoff is on. Refract hands off to a fresh Conversation when the agent is idle, with a summary.'
const AUTO_STOOD_DOWN_DETAIL = 'Automatic handoff stopped after an error. Hand off now to continue in a fresh Conversation with a summary.'

/** The banner returns once the count has grown `LONG_CONVERSATION_BANNER_REPEAT` calls past the count it was dismissed at. */
export function showsLongConversationBanner(calls: number, dismissedAt: number | null): boolean {
  return calls >= LONG_CONVERSATION_BANNER_CALLS && (dismissedAt === null || calls >= dismissedAt + LONG_CONVERSATION_BANNER_REPEAT)
}

/** The "Hand off failed" error and the Long conversation info entries for the composer banner slot. */
export function longConversationEntries(state: LongConversationState): ComposerBanner[] {
  const { calls, dismissedAt, error, autoHandoff, stoodDown, sessionStopped, handOff, reasonId } = state
  const banners: ComposerBanner[] = []
  const showsBanner = showsLongConversationBanner(calls, dismissedAt)
  const handOffAction = (label: string): NonNullable<ComposerBanner['actions']>[number] => ({
    label,
    variant: 'ghost',
    ariaDisabled: handOff.disabled,
    describedBy: handOff.reason ? reasonId : undefined,
    className: ARIA_DISABLED_DIM_CLASS,
    onClick: handOff.run
  })
  if (error) {
    const offersHandOff = autoHandoff && !sessionStopped
    // One element carries the reason id: the long-conversation banner's detail when it shows, else this one.
    const ownsReason = offersHandOff && handOff.reason !== null && !showsBanner
    banners.push({
      id: 'handoff-error',
      severity: 'error',
      title: 'Hand off failed',
      detail: ownsReason ? (
        <>
          {endsSentence(error)}
          <span id={reasonId}>{reasonText(handOff.reason ?? '')}</span>
        </>
      ) : (
        error
      ),
      role: 'alert',
      slot: 'handoff-error',
      actions: [
        ...(offersHandOff ? [{ ...handOffAction('Hand off now'), ariaLabel: 'Hand off now after the failure' }] : []),
        { label: 'Dismiss', ariaLabel: 'Dismiss handoff error', variant: 'text', onClick: state.onDismissError }
      ]
    })
  }
  if (showsBanner) {
    banners.push({
      id: 'long-conversation',
      severity: 'info',
      title: `Long conversation, ${calls} calls`,
      detail: (
        <>
          {autoHandoff ? (stoodDown ? AUTO_STOOD_DOWN_DETAIL : AUTO_ON_DETAIL) : 'Hand off to continue in a fresh conversation with a summary. Nothing is blocked.'}
          {handOff.reason && <span id={reasonId}>{reasonText(handOff.reason)}</span>}
        </>
      ),
      role: 'region',
      label: 'Long conversation',
      slot: 'long-conversation-banner',
      actions: [
        handOffAction(autoHandoff ? 'Hand off now' : 'Hand off'),
        { label: 'Dismiss', ariaLabel: 'Dismiss long conversation notice', variant: 'text', onClick: state.onDismissBanner }
      ]
    })
  }
  return banners
}

export function useLongConversationBanners(sessionId: string): ComposerBanner[] {
  const entry = useTokenGuardCallsStore((s) => s.bySession[sessionId])
  const error = useTokenGuardCallsStore((s) => s.handoffError[sessionId] ?? null)
  const stoodDown = useTokenGuardCallsStore((s) => s.autoHandoffStoodDown[sessionId] ?? false)
  const sessionStopped = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status === 'stopped')
  const autoHandoff = useSettingsStore((s) => s.settings.autoHandoff !== false)
  const handOff = useHandOff(sessionId)
  return longConversationEntries({
    calls: entry?.calls ?? 0,
    dismissedAt: entry?.bannerDismissedAt ?? null,
    error,
    autoHandoff,
    stoodDown,
    sessionStopped,
    handOff,
    reasonId: `long-conversation-banner-reason-${sessionId}`,
    onDismissError: () => {
      useTokenGuardCallsStore.getState().dismissHandoffError(sessionId)
      focusSessionPane(sessionId)
    },
    onDismissBanner: () => {
      useTokenGuardCallsStore.getState().dismissBanner(sessionId)
      focusSessionPane(sessionId)
    }
  })
}
