// The Status line's "Long Conversation" readout and the pane banner repeating the offer (an entry
// in the composer banner slot), both with a real Hand off button. State is stated in text, not
// colour. The screen-reader announcement is one visually hidden `role="status"` whose text only
// changes when a threshold (300, 500) is crossed upward while mounted, so it is spoken once per
// threshold per Conversation, never per call and never on load; Hand off progress is announced
// through a second polite status.
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent } from 'react'
import { cn } from '@/lib/utils'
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

/** Why Hand off is unavailable right now, or null when it can run. */
export function handOffReason(status: string | undefined, handingOff: boolean): string | null {
  if (handingOff) return 'Handing off…'
  if (status === 'idle') return null
  return status === 'stopped' ? 'Start the agent to hand off.' : 'Available when the Session is idle'
}

function useHandOff(sessionId: string) {
  const status = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status)
  const handingOff = useTokenGuardCallsStore((s) => s.handingOff[sessionId] ?? false)
  const disabled = handingOff || status !== 'idle'
  return {
    disabled,
    reason: handOffReason(status, handingOff),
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

export function announcementFor(calls: number, autoHandoff: boolean): string {
  if (calls >= LONG_CONVERSATION_BANNER_CALLS) {
    return autoHandoff
      ? `This Conversation has reached ${calls} model calls. Refract will hand off to a fresh Conversation when the Session is idle.`
      : `Very long Conversation, over ${LONG_CONVERSATION_BANNER_CALLS} model calls. Hand off to continue in a fresh Conversation.`
  }
  return `Long Conversation, over ${LONG_CONVERSATION_CALLS} model calls. You can hand off to a fresh Conversation.`
}

/** True when `calls` moved up across the 300 or 500 threshold since `was`. */
export function crossedThreshold(was: number, calls: number): boolean {
  return [LONG_CONVERSATION_CALLS, LONG_CONVERSATION_BANNER_CALLS].some((t) => was < t && calls >= t)
}

// Text for the polite status: set only when a threshold is crossed upward after the first count
// arrived, so reopening a Session that is already past one stays silent.
function useThresholdAnnouncement(sessionId: string, calls: number | undefined, autoHandoff: boolean): string {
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
      setText(announcementFor(calls, autoHandoff))
    } else if (calls < was) {
      setText('')
    }
  }, [sessionId, calls, autoHandoff])
  return text
}

interface ChipViewProps {
  calls: number
  reason: string | null
  disabled: boolean
  reasonId: string
  onHandOff: () => void
}

// The reason is visually hidden so the narrow Status line keeps one short row; the button still points at it.
export function LongConversationChipView({ calls, reason, disabled, reasonId, onHandOff }: ChipViewProps) {
  return (
    <ReadoutItem className="min-w-0 max-w-full shrink">
      <span aria-hidden className="min-w-0 truncate" title={`Long Conversation, ${calls} calls`}>{`Long Conversation, ${calls} calls`}</span>
      <span className="sr-only">{`Long Conversation, ${calls} model calls`}</span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label="Hand off this Conversation"
        aria-disabled={disabled}
        aria-describedby={reason ? reasonId : undefined}
        className={cn(ARIA_DISABLED_DIM_CLASS, 'shrink-0')}
        onClick={onHandOff}
      >
        Hand off
      </Button>
      {reason && (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      )}
    </ReadoutItem>
  )
}

export function LongConversationChip({ sessionId }: { sessionId: string }) {
  const entryCalls = useTokenGuardCallsStore((s) => s.bySession[sessionId]?.calls)
  const notice = useTokenGuardCallsStore((s) => s.handoffNotice[sessionId] ?? '')
  const autoHandoff = useSettingsStore((s) => s.settings.autoHandoff !== false)
  const handOff = useHandOff(sessionId)
  const calls = entryCalls ?? 0
  const announcement = useThresholdAnnouncement(sessionId, entryCalls, autoHandoff)
  return (
    <>
      <span role="status" className="sr-only">
        {announcement}
      </span>
      <span role="status" className="sr-only">
        {notice}
      </span>
      {calls >= LONG_CONVERSATION_CALLS && (
        <LongConversationChipView
          calls={calls}
          reason={handOff.reason}
          disabled={handOff.disabled}
          reasonId={`long-conversation-chip-reason-${sessionId}`}
          onHandOff={handOff.run}
        />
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
  /** Each banner owns the reason text its button points at, so neither description dangles when the other is absent. */
  errorReasonId: string
  bannerReasonId: string
  onDismissError: () => void
  onDismissBanner: () => void
  /** Whether the failure banner's Hand off now holds focus, so it can be handed on if the button goes away. */
  onErrorFocusChange: (handOffNowFocused: boolean) => void
}

export const HAND_OFF_NOW_FAILURE_LABEL = 'Hand off now after the failure'

const endsSentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`)

const reasonText = (reason: string): string => ` ${endsSentence(reason)}`

const AUTO_ON_DETAIL = 'Automatic handoff is on. Refract hands off to a fresh Conversation when the Session is idle, with a summary.'
const AUTO_STOOD_DOWN_DETAIL = 'Automatic handoff is off for this Conversation after an error. Hand off now to continue in a fresh Conversation with a summary.'
const MANUAL_DETAIL = 'Hand off to continue in a fresh Conversation with a summary. Nothing is blocked.'

/** The banner returns once the count has grown `LONG_CONVERSATION_BANNER_REPEAT` calls past the count it was dismissed at. */
export function showsLongConversationBanner(calls: number, dismissedAt: number | null): boolean {
  return calls >= LONG_CONVERSATION_BANNER_CALLS && (dismissedAt === null || calls >= dismissedAt + LONG_CONVERSATION_BANNER_REPEAT)
}

/** The "Hand off failed" error and the Long Conversation info entries for the composer banner slot. */
export function longConversationEntries(state: LongConversationState): ComposerBanner[] {
  const { calls, dismissedAt, error, autoHandoff, stoodDown, sessionStopped, handOff, errorReasonId, bannerReasonId, onErrorFocusChange } = state
  const banners: ComposerBanner[] = []
  const handOffAction = (label: string, reasonId: string): NonNullable<ComposerBanner['actions']>[number] => ({
    label,
    variant: 'ghost',
    ariaDisabled: handOff.disabled,
    describedBy: handOff.reason ? reasonId : undefined,
    className: ARIA_DISABLED_DIM_CLASS,
    onClick: handOff.run
  })
  if (error) {
    const offersHandOff = autoHandoff && !sessionStopped
    banners.push({
      id: 'handoff-error',
      severity: 'error',
      title: 'Hand off failed',
      detail:
        offersHandOff && handOff.reason !== null ? (
          <>
            {endsSentence(error)}
            <span id={errorReasonId}>{reasonText(handOff.reason)}</span>
          </>
        ) : (
          error
        ),
      role: 'alert',
      slot: 'handoff-error',
      onFocus: (event: FocusEvent<HTMLElement>) => onErrorFocusChange(event.target.getAttribute('aria-label') === HAND_OFF_NOW_FAILURE_LABEL),
      // Focus leaving for another element clears it; a removed button fires no such blur with a target.
      onBlur: (event: FocusEvent<HTMLElement>) => {
        if (event.relatedTarget) onErrorFocusChange(false)
      },
      actions: [
        ...(offersHandOff ? [{ ...handOffAction('Hand off now', errorReasonId), ariaLabel: HAND_OFF_NOW_FAILURE_LABEL }] : []),
        { label: 'Dismiss', ariaLabel: 'Dismiss handoff error', variant: 'text', onClick: state.onDismissError }
      ]
    })
  }
  if (showsLongConversationBanner(calls, dismissedAt)) {
    banners.push({
      id: 'long-conversation',
      severity: 'info',
      title: `Long Conversation, ${calls} calls`,
      detail: (
        <>
          {autoHandoff ? (stoodDown ? AUTO_STOOD_DOWN_DETAIL : AUTO_ON_DETAIL) : MANUAL_DETAIL}
          {handOff.reason && <span id={bannerReasonId}>{reasonText(handOff.reason)}</span>}
        </>
      ),
      role: 'region',
      label: 'Long Conversation',
      slot: 'long-conversation-banner',
      actions: [
        handOffAction(autoHandoff ? 'Hand off now' : 'Hand off', bannerReasonId),
        { label: 'Dismiss', ariaLabel: 'Dismiss long Conversation notice', variant: 'text', onClick: state.onDismissBanner }
      ]
    })
  }
  return banners
}

/** Hand off now left the failure banner while it had focus (the Session stopped), and nothing else took focus. */
export function movesFocusToDismiss(args: { sessionStopped: boolean; heldFocus: boolean; focusIsOnPage: boolean }): boolean {
  return args.sessionStopped && args.heldFocus && !args.focusIsOnPage
}

export function useLongConversationBanners(sessionId: string): ComposerBanner[] {
  const entry = useTokenGuardCallsStore((s) => s.bySession[sessionId])
  const error = useTokenGuardCallsStore((s) => s.handoffError[sessionId] ?? null)
  const stoodDown = useTokenGuardCallsStore((s) => s.autoHandoffStoodDown[sessionId] ?? false)
  const sessionStopped = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status === 'stopped')
  const autoHandoff = useSettingsStore((s) => s.settings.autoHandoff !== false)
  const handOff = useHandOff(sessionId)
  const handOffNowFocused = useRef(false)

  useEffect(() => {
    if (error === null) handOffNowFocused.current = false
  }, [error])

  // Runs after the commit that removed the button, when focus has already fallen back to <body>.
  useLayoutEffect(() => {
    const active = document.activeElement
    const focusIsOnPage = active !== null && active !== document.body
    if (!movesFocusToDismiss({ sessionStopped, heldFocus: handOffNowFocused.current, focusIsOnPage })) return
    handOffNowFocused.current = false
    document
      .querySelector<HTMLElement>(`[data-session-pane="${CSS.escape(sessionId)}"] [data-slot="handoff-error"] button[aria-label="Dismiss handoff error"]`)
      ?.focus()
  }, [sessionStopped, sessionId])

  return longConversationEntries({
    calls: entry?.calls ?? 0,
    dismissedAt: entry?.bannerDismissedAt ?? null,
    error,
    autoHandoff,
    stoodDown,
    sessionStopped,
    handOff,
    errorReasonId: `long-conversation-error-reason-${sessionId}`,
    bannerReasonId: `long-conversation-banner-reason-${sessionId}`,
    onDismissError: () => {
      handOffNowFocused.current = false
      useTokenGuardCallsStore.getState().dismissHandoffError(sessionId)
      focusSessionPane(sessionId)
    },
    onDismissBanner: () => {
      useTokenGuardCallsStore.getState().dismissBanner(sessionId)
      focusSessionPane(sessionId)
    },
    onErrorFocusChange: (focused) => {
      handOffNowFocused.current = focused
    }
  })
}
