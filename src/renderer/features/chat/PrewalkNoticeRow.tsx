import * as React from 'react'
import { InfoIcon } from 'lucide-react'
import { BinaryAskRow } from '@/components/BinaryAskRow'
import { EMPTY_TRANSCRIPT, useBinaryAnswerStore, useSessionsStore, useTranscriptStore } from '@/state'
import { liveGoal, useGoalStore } from '@/state/goal-store'
import type { PrewalkNotice } from '../../../shared/prewalkNotice'
import { RoleTitleBadge } from '../settings/RoleTitleBadge'
import { CollapsedLine, LABEL_COLUMN_CONTENT_CLASS } from './CollapsedLine'
import { prewalkDetails, prewalkPlans, prewalkSentence, SUGGEST_QUESTION } from './prewalkNoticeText'
import { planFirst, promptToResend, suggestAskDisabledReason, TURN_FINISHED_REASON } from './prewalkSuggestAsk'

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
  const status = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status)
  const stopped = status === 'stopped'
  const working = status === 'working'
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
    const prompt = promptToResend(items, indexOfItem(items, itemId))
    if (prompt === null) return
    if (await planFirst(sessionId, prompt)) useBinaryAnswerStore.getState().answer(sessionId, itemId, 'yes')
  }

  return (
    <BinaryAskRow
      lead={
        <>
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
    <div>
      <CollapsedLine
        icon={<InfoIcon className="size-4 shrink-0 text-notice-info-fg" />}
        summaryWrap
        summaryClassName="text-notice-info-fg"
        summary={
          notice.outcome === 'suggested' && sessionId && itemId ? (
            <SuggestedRow notice={notice} raw={text} sessionId={sessionId} itemId={itemId} />
          ) : (
            <>
              <Chips plans={prewalkPlans(notice)} /> {prewalkSentence(notice)}
            </>
          )
        }
      />
      <p className={`${LABEL_COLUMN_CONTENT_CLASS} pr-2 text-xs text-muted-foreground [overflow-wrap:anywhere]`}>
        <span className="sr-only">Info: </span>
        {details}
      </p>
    </div>
  )
}
