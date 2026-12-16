import { Spinner } from '@/components/ui/spinner'
import { COMPLETE_LOOK } from '@/components/NodeStatusIcon'
import { memo, useId } from 'react'
import { InlineStatus } from '@/components/InlineStatus'
import { CHECKBOX_BOX_ONLY_CLASS, CHECKBOX_DONE_CLASS, CheckboxDoneIndicator, CheckboxItem } from '@/components/ui/checkbox'
import { INSET_FOCUS_RING_CLASS } from '@/components/ui/focus-classes'
import { cn } from '@/lib/utils'
import { clearHighlightUnlessFocusWithin, selectRowHighlight, useChecklistHighlightStore } from '@/state/checklist-highlight'
import { selectSessionChecklist, useChecklistStore, type ItemRefusal } from '@/state/checklist-store'
import type { ChecklistItem } from '../../../../shared/checklist'
import { refusalMessage, refusalTone } from './checklist-refusal'
import { autoRunChip, CHECKLIST_STATUS_GLYPH } from './checklist-status'
import { ChecklistItemControls } from './ChecklistItemControls'
import { AutoRunChip, ScheduleButton, TimeChip, showsTimeChip } from './TimeChip'
import { useChecklistClockStore } from '@/state/checklist-clock'
import { AlarmBell } from './AlarmBell'
import { showsBell } from './time-box-input'
import { TookLine } from './TookLine'
import { DependenciesTrigger } from './DependsOnDisclosure'
import { useRowDrawerTriggers } from './row-drawers'
import { timeLabel } from './time-box'
import { needsValueToTick } from './checklist-tick'
import { displayStatus, isWaitingRow } from './checklist-next'
import { OwnerAvatar } from './OwnerAvatar'

interface ChecklistRowProps {
  item: ChecklistItem
  /** Item ids restart per checklist, so the controls' drafts are keyed by both. */
  sessionId: string
  checklistId: string
  /** Whether the Session's agent is up; computed once by the panel. */
  agentRunning: boolean
  /** A `checklist.mutate` for this item is in flight. */
  pending: boolean
  refusal?: ItemRefusal
  /** This is the checklist's one computed Next step (`computeNextId`); the stored `next` status alone never decides it. */
  isNext: boolean
  /** The developer's name and image and the agent's name, for the owner avatar. */
  userName?: string
  userAvatarUrl?: string
  agentName: string
  /** The Manager name for the item's `assignee` in a Director tree; absent when the step has none. */
  assigneeName?: string
  onTick: (itemId: string) => void
  /** Inside an enclosing card (the Subagents card) the row stays a divided flat row, so no card sits in a card. */
  flat?: boolean
}

const PLAIN_TEXT = 'whitespace-pre-wrap break-words'

function showHighlight(sessionId: string, itemId: string): void {
  const items = selectSessionChecklist(useChecklistStore.getState(), sessionId).checklist?.items
  if (items !== undefined) useChecklistHighlightStore.getState().show(items, itemId)
}

/** One checklist item: tick, text, status with icon and word, who completed it, its value, and why a tick was refused. */
function ChecklistRowView({ item, sessionId, checklistId, agentRunning, pending, refusal, isNext, userName, userAvatarUrl, agentName, assigneeName, onTick, flat = false }: ChecklistRowProps) {
  const id = useId()
  const numberId = `${id}-number`
  const textId = `${id}-text`
  const reasonId = `${id}-reason`
  const complete = item.status === 'complete'
  const needsValue = needsValueToTick(item)
  const nextId = isNext ? item.id : null
  const status = displayStatus(item, nextId)
  const { Icon, className, word, showWord: glyphShowsWord } = CHECKLIST_STATUS_GLYPH[status]
  const timed = showsBell(item)
  // Only the chip's own state: a timed row whose chip renders nothing keeps its visible status word.
  const chipShown = useChecklistClockStore((state) => timed && showsTimeChip(item, state.now))
  const wordOnRail = glyphShowsWord && status !== 'next'
  // The chip already says a step is running or overdue, so a running step hides the word but is still announced; Blocked says something the chip never does.
  const showWord = wordOnRail && !(chipShown && status === 'in_progress')
  const announceOnly = wordOnRail && !showWord
  const ownerId = `${id}-owner`
  const badgeId = `${id}-next`
  const yoursId = `${id}-yours`
  // The marker is text, never colour alone (FR-738); a step assigned to another Manager shows that name instead.
  const assignedHere = item.assignee !== undefined && item.assignee === sessionId
  const completedBy = complete ? (item.completedBy ?? item.updatedBy) : undefined
  const statusId = `${id}-status`
  const describedBy = [ownerId, assignedHere ? yoursId : null, isNext ? badgeId : null, showWord || announceOnly || completedBy !== undefined ? statusId : null, needsValue ? reasonId : null].filter((part) => part !== null).join(' ') || undefined
  const highlight = useChecklistHighlightStore((state) => selectRowHighlight(state, item.id))
  // Only the sentence is read from the clock, so the row re-renders when the run state moves, not on every tick.
  const runSentence = useChecklistClockStore((state) => autoRunChip(item, state.now)?.sentence ?? null)
  const runId = `${id}-run`
  const triggerFor = useRowDrawerTriggers(sessionId, checklistId, item.id)
  const depCount = item.dependsOn?.length ?? 0
  const showDeps = !complete
  const tookShown = complete && timeLabel(item, 0) !== null
  const waitingMuted = isWaitingRow(item, nextId)

  return (
    <li
      data-slot="checklist-row"
      data-checklist-item={item.id}
      data-dependency-highlight={highlight?.relation}
      aria-current={isNext ? 'step' : undefined}
      // Hover or focus anywhere in the row marks its neighbours; leaving the row clears them unless focus is still inside it.
      onMouseEnter={() => showHighlight(sessionId, item.id)}
      onMouseLeave={(event) => clearHighlightUnlessFocusWithin(event.currentTarget, event.currentTarget.ownerDocument.activeElement)}
      onFocus={() => showHighlight(sessionId, item.id)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) useChecklistHighlightStore.getState().clear()
      }}
      // The top padding is always the label's height, so the label never covers the first line and marking a row never moves its neighbours; the ring is inset. The row takes focus (tabindex set on demand) only when a closed drawer leaves no control to return to.
      className={cn(
        'relative flex flex-col gap-1 px-2 pb-2 pt-4 text-sm',
        flat ? 'border-b border-divider last:border-b-0' : 'mb-2 rounded-lg last:mb-0 forced-colors:border forced-colors:border-[CanvasText]',
        INSET_FOCUS_RING_CLASS,
        // Next's own fill replaces the card fill; the word "Next" stays, so the fill is never the only signal.
        isNext ? 'bg-checklist-next-bg' : !flat && 'bg-chat-card-bg',
        highlight !== undefined && 'ring-2 ring-inset ring-ring'
      )}
    >
      {highlight !== undefined && (
        <span data-dependency-label className="pointer-events-none absolute end-2 top-0 rounded-b-sm bg-muted px-1 text-xs leading-none text-accent-text forced-colors:text-[CanvasText]">
          {highlight.relation === 'blocks' ? 'Blocks' : 'Depends on'} #{highlight.of}
        </span>
      )}
      <div className="grid grid-cols-[18px_minmax(0,1fr)_fit-content(45%)] items-start gap-x-2 gap-y-1">
        <span className="grid size-[18px] place-items-center">
          <CheckboxItem
            checked={complete}
            // Never `disabled`: that would drop focus to the body while the result is pending. The store ignores a tick while pending or still missing its value.
            aria-disabled={pending || needsValue}
            aria-busy={pending}
            aria-labelledby={runSentence === null ? `${numberId} ${textId}` : `${numberId} ${textId} ${runId}`}
            aria-describedby={describedBy}
            onCheckedChange={() => onTick(item.id)}
            className={cn(CHECKBOX_BOX_ONLY_CLASS, CHECKBOX_DONE_CLASS, 'relative after:absolute after:-inset-1 after:content-[""]')}
          >
            {pending ? (
              <Spinner className="size-3" />
            ) : (
              <CheckboxDoneIndicator>
                <COMPLETE_LOOK.Icon aria-hidden className={cn('size-4', COMPLETE_LOOK.className, 'forced-colors:text-[CanvasText]')} />
              </CheckboxDoneIndicator>
            )}
          </CheckboxItem>
        </span>
        <span className="flex min-w-0 items-baseline gap-1">
          <span id={numberId} data-checklist-number className="shrink-0 text-xs text-muted-foreground">
            #{item.id}
          </span>
          <span id={textId} className={cn(PLAIN_TEXT, 'min-w-0', (complete || waitingMuted) && 'text-muted-foreground')}>
            {item.text}
          </span>
          {runSentence !== null && (
            <span id={runId} className="sr-only">
              , {runSentence}
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-2">
          <OwnerAvatar id={ownerId} owner={item.owner} userName={userName} userAvatarUrl={userAvatarUrl} agentName={agentName} assigneeName={assigneeName} />
          {assignedHere && (
            <span id={yoursId} data-slot="assigned-to-open-session" className="shrink-0 text-xs font-medium text-foreground">
              Yours
            </span>
          )}
          {isNext && (
            <span id={badgeId} data-slot="next-badge" className={cn('inline-flex shrink-0 items-center gap-1 text-xs', CHECKLIST_STATUS_GLYPH.next.className)}>
              <CHECKLIST_STATUS_GLYPH.next.Icon aria-hidden className="size-4 shrink-0" />
              <span>{CHECKLIST_STATUS_GLYPH.next.word}</span>
            </span>
          )}
        </span>
        <div className="col-span-2 col-start-2 min-w-0">
          <ChecklistItemControls
            sessionId={sessionId}
            checklistId={checklistId}
            item={item}
            agentRunning={agentRunning}
            metaStart={[
              timed && <TimeChip key="time" item={item} trigger={triggerFor('schedule', 'chip')} />,
              timed && <AlarmBell key="bell" item={item} trigger={triggerFor('schedule', 'bell')} />,
              runSentence !== null && <AutoRunChip key="run" item={item} />,
              showDeps && depCount > 0 && <DependenciesTrigger key="deps" item={item} trigger={triggerFor('deps', 'deps')} />
            ]}
            metaEnd={[
              tookShown && <TookLine key="took" item={item} />,
              (showWord || announceOnly || completedBy !== undefined) && (
                <span key="status" id={statusId} className={cn('inline-flex items-center gap-1 text-xs', className)}>
                  {!complete && <Icon aria-hidden className="size-4 shrink-0" />}
                  {!showWord && <span className="sr-only">{word}</span>}
                  {showWord && <span>{word}</span>}
                  {completedBy !== undefined && <span className="text-muted-foreground">Completed by {completedBy === 'agent' ? 'the agent' : 'you'}</span>}
                </span>
              )
            ]}
            actionsStart={
              <>
                {!timed && !complete && <ScheduleButton item={item} trigger={triggerFor('schedule', 'schedule')} />}
                {showDeps && depCount === 0 && <DependenciesTrigger item={item} trigger={triggerFor('deps', 'deps')} />}
              </>
            }
            belowRail={
              <>
                {needsValue && (
                  <p id={reasonId} className="text-xs text-muted-foreground">
                    This item needs a value before it can be ticked.
                  </p>
                )}
                {refusal !== undefined && (
                  <InlineStatus tone={refusalTone(refusal)} density="compact" className={cn('p-0', PLAIN_TEXT)}>
                    {refusalMessage(refusal)}
                  </InlineStatus>
                )}
              </>
            }
          />
        </div>
      </div>
    </li>
  )
}

/** A row re-renders only when its item revision, pending flag or refusal changes; `onTick` is stable. */
export const ChecklistRow = memo(
  ChecklistRowView,
  (a, b) =>
    a.item.rev === b.item.rev &&
    // Rust stamps a run's outcome beside the items without bumping their revision.
    a.item.autoRun === b.item.autoRun &&
    a.item.autoRunState === b.item.autoRunState &&
    a.pending === b.pending &&
    a.refusal === b.refusal &&
    a.onTick === b.onTick &&
    a.sessionId === b.sessionId &&
    a.checklistId === b.checklistId &&
    a.agentRunning === b.agentRunning &&
    a.isNext === b.isNext &&
    a.flat === b.flat &&
    a.userName === b.userName &&
    a.userAvatarUrl === b.userAvatarUrl &&
    a.agentName === b.agentName &&
    a.assigneeName === b.assigneeName &&
    // Rust derives `waitingOn` per snapshot, so it can change while this item's own revision does not.
    (a.item.waitingOn ?? []).join() === (b.item.waitingOn ?? []).join()
)
