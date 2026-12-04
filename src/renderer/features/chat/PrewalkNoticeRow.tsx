import * as React from 'react'
import { InfoIcon } from 'lucide-react'
import { BinaryAskRow } from '@/components/BinaryAskRow'
import { EMPTY_TRANSCRIPT, useBinaryAnswerStore, useSessionsStore, useTranscriptStore } from '@/state'
import { liveGoal, useGoalStore } from '@/state/goal-store'
import type { PrewalkNotice } from '../../../shared/prewalkNotice'
import { RoleTitleBadge } from '../settings/RoleTitleBadge'
import { CollapsedLine } from './CollapsedLine'
import { prewalkDetails, prewalkPlans, prewalkSentence, SUGGEST_QUESTION } from './prewalkNoticeText'
import { planFirst, resendablePrompt, suggestAskDisabledReason, TURN_FINISHED_REASON } from './prewalkSuggestAsk'

function Chips({ plans }: { plans: boolean }) {
  if (!plans) return <RoleTitleBadge role="default">Default</RoleTitleBadge>
  return (
    <span className="inline-flex items-center gap-1 align-middle">
      <RoleTitleBadge role="plan">Plan</RoleTitleBadge>
      <span aria-hidden="true">-&gt;</span>
      <span className="sr-only">to</span>
      <RoleTitleBadge role="task">Task</RoleTitleBadge>
    </span>
  )
}

/** Index of `itemId` in `items`, searched from the end because a notice sits near the newest rows; -1 when gone. */
function indexOfItem(items: readonly { id: string }[], itemId: string): number {
  for (let i = items.length - 1; i >= 0; i--) if (items[i]?.id === itemId) return i
  return -1
}

function SuggestedRow({ notice, raw, sessionId, itemId }: { notice: PrewalkNotice; raw: string; sessionId: string; itemId: string }) {
  const stopped = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status === 'stopped')
  const working = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status === 'working')
  const goal = useGoalStore((s) => liveGoal(s.bySession[sessionId]) !== null)
  const answer = useBinaryAnswerStore((s) => s.bySession[sessionId]?.[itemId])
  // A string (or undefined) so the subscription only re-renders when the reason itself changes.
  const disabledReason = useTranscriptStore((s) => {
    const items = s.bySession[sessionId]?.items ?? EMPTY_TRANSCRIPT.items
    const index = indexOfItem(items, itemId)
    return index < 0 ? TURN_FINISHED_REASON : suggestAskDisabledReason({ stopped, goal, working, items, index })
  })

  async function yes() {
    const items = useTranscriptStore.getState().bySession[sessionId]?.items ?? EMPTY_TRANSCRIPT.items
    const prompt = resendablePrompt(items, indexOfItem(items, itemId))
    if (prompt === null) return
    await planFirst(sessionId, prompt, () => useBinaryAnswerStore.getState().answer(sessionId, itemId, 'yes'))
  }

  return (
    <BinaryAskRow
      lead={
        <>
          <span className="sr-only">Info: {prewalkDetails(notice, raw)}</span>
          <Chips plans />
        </>
      }
      question={SUGGEST_QUESTION}
      onYes={yes}
      onNo={() => void useBinaryAnswerStore.getState().answer(sessionId, itemId, 'no')}
      disabledReason={disabledReason}
      answer={answer}
    />
  )
}

interface PrewalkNoticeRowProps {
  notice: PrewalkNotice
  /** OMP's own text, kept for the tooltip and the screen reader. */
  text: string
  sessionId?: string | null
  itemId?: string
}

/** A prewalk-source notice OMP 19.4.1 sent, as chips plus a sentence; `suggested` is the question with Yes and No. */
export function PrewalkNoticeRow({ notice, text, sessionId, itemId }: PrewalkNoticeRowProps) {
  const details = prewalkDetails(notice, text)

  return (
    <CollapsedLine
      icon={<InfoIcon className="size-4 shrink-0 text-notice-info-fg" />}
      iconTooltip={details}
      iconTooltipInName
      summaryWrap
      summaryClassName="text-notice-info-fg"
      summary={
        notice.outcome === 'suggested' && sessionId && itemId ? (
          <SuggestedRow notice={notice} raw={text} sessionId={sessionId} itemId={itemId} />
        ) : (
          <>
            <span className="sr-only">Info: {details} </span>
            <Chips plans={prewalkPlans(notice)} /> {prewalkSentence(notice)}
          </>
        )
      }
    />
  )
}
