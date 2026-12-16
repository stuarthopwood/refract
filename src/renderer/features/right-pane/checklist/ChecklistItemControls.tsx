import { BracesIcon, FastForwardIcon, MessageSquareTextIcon, PencilLineIcon, PlayIcon } from 'lucide-react'
import { useEffect, useRef, type ReactNode, type Ref } from 'react'
import { ARIA_DISABLED_DIM_CLASS } from '@/components/ui/disabled-classes'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/IconButton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { draftKey, selectOpenDrawer, useChecklistDraftsStore, type ItemNote } from '@/state/checklist-drafts'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { runItemNow, sendItemAction } from '@/state/checklist-item-send'
import { useChecklistClockStore } from '@/state/checklist-clock'
import { useSessionsStore } from '@/state/sessions-store'
import type { AutoRunState, ChecklistItem } from '../../../../shared/checklist'
import { autoRunState } from './auto-run'
import { ItemNoteLine } from './ItemForm'
import { AskValueDrawer } from './AskValueDrawer'
import { ChecklistDrawer } from './ChecklistDrawer'
import { ChecklistRail } from './ChecklistRail'
import { DependenciesDrawer } from './DependenciesDrawer'
import { ScheduleDrawer } from './ScheduleDrawer'
import { drawerId, drawerLabel, drawerTriggerId, drawerTriggerIds } from './row-drawers'
import {
  canRefocusAfterSend,
  canRunNowTo,
  canRunWithAgent,
  derivePresentation,
  dismissForm,
  isNoteStale,
  RUN_WITH_AGENT_LABEL,
  runWithAgentName,
  runWithAgentReason,
  shouldFocusOnOpen,
  showsRunWithAgent,
  submitAndRefocus,
  itemTargetSession,
  type ItemFormMode
} from './item-controls'

interface ControlsViewProps {
  item: ChecklistItem
  open: boolean
  text: string
  agentRunning: boolean
  /** Run now's own gate: a running agent, or an idle-stopped one that the send wakes; defaults to `agentRunning`. Run with agent and Ask still need a running agent. */
  runNowAvailable?: boolean
  inFlight: boolean
  note: ItemNote | undefined
  /** Where the scheduled run stands now; "Run now" shows for any step that has one. */
  runState?: AutoRunState
  rootRef?: Ref<HTMLDivElement>
  disclosureRef?: Ref<HTMLButtonElement>
  /** The Value set control, so closing the form from it returns focus there rather than to Ask. */
  valueSetRef?: Ref<HTMLButtonElement>
  textareaRef?: Ref<HTMLTextAreaElement>
  /** Rail metadata before the value item (time, bell, deps), in display order; falsy entries are skipped. */
  metaStart?: readonly ReactNode[]
  /** Rail metadata after the value item (took, waiting-on, status). */
  metaEnd?: readonly ReactNode[]
  /** An action placed before Ask or provide a value. */
  actionsStart?: ReactNode
  /** Full-width lines directly under the rail: the needs-a-value reason and a refusal. */
  belowRail?: ReactNode
  /** The Schedule or Dependencies drawer when it is the row's open one; the Ask / Value drawer is this view's own. */
  drawer?: ReactNode
  /** The DOM id of the control that opened the Ask / Value drawer, which a close returns focus to. */
  triggerId?: string
  /** `returnFocusTo` names which control a close gives focus back to; the default is the form's opener. */
  onToggle: (returnFocusTo?: 'valueSet' | 'disclosure') => void
  /** `openedFrom` names the control that opened the form, so every close returns focus to it. */
  onNeedsValue: (openedFrom?: 'valueSet') => void
  onRunWithAgent: () => void
  onRunNow?: () => void
  onTextChange: (text: string) => void
  /** Sends in the segment the developer chose in the drawer. */
  onSend: (mode: ItemFormMode) => void
  onClose: () => void
}

export const RUN_NOW_BLOCKED_HINT = 'Start the agent first'
export const RUN_NOW_SENDING_HINT = 'Sending to the agent'

/** How much of a value the "Value set" tooltip carries; the full value is in the open form. */
const VALUE_TITLE_MAX = 200

/** The per-item buttons and the one open form; a pure view so it can be tested without a DOM. */
export function ChecklistItemControlsView({
  item,
  open,
  text,
  agentRunning,
  runNowAvailable,
  inFlight,
  note,
  runState = 'off',
  rootRef,
  disclosureRef,
  valueSetRef,
  textareaRef,
  metaStart = [],
  metaEnd = [],
  actionsStart,
  belowRail,
  drawer,
  triggerId,
  onToggle,
  onNeedsValue,
  onRunWithAgent,
  onRunNow,
  onTextChange,
  onSend,
  onClose
}: ControlsViewProps) {
  const askDrawerId = drawerId('askValue', item.id)
  const triggerIds = { ask: drawerTriggerId('ask', item.id), valueSet: drawerTriggerId('valueSet', item.id) }
  const hintId = `checklist-item-form-${item.id}-do-hint`
  const awaitingInput = derivePresentation(item) === 'awaiting_input'
  const runWithAgent = showsRunWithAgent(item)
  const reason = runWithAgent ? runWithAgentReason(item, agentRunning) : null
  const reasonVisible = reason !== null && open
  const working = item.status === 'in_progress'
  const busy = inFlight || working
  const runBlocked = !canRunWithAgent(item) || !agentRunning || inFlight
  const runNow = runWithAgent && runState !== 'off'
  const runNowBlocked = !runNowAvailable || inFlight
  // Every blocked case says why; a send in flight is brief, so its reason is for the screen reader alone.
  const runNowHint = !runNowAvailable ? RUN_NOW_BLOCKED_HINT : inFlight ? RUN_NOW_SENDING_HINT : null
  const runNowHintId = `checklist-item-form-${item.id}-run-now-hint`
  const hasValue = item.value !== undefined && item.value !== ''
  const valueTitle = hasValue && item.value !== undefined ? `Value: ${item.value.length > VALUE_TITLE_MAX ? `${item.value.slice(0, VALUE_TITLE_MAX)}…` : item.value}` : undefined

  return (
    <div data-slot="checklist-item-controls" ref={rootRef} className="relative flex flex-col gap-1">
      <ChecklistRail
        metadata={[
          ...metaStart,
          hasValue && (
            <IconButton
              ref={valueSetRef}
              id={triggerIds.valueSet}
              size="icon-xs"
              label={`Value set for ${item.text}`}
              description={valueTitle}
              aria-expanded={open}
              aria-controls={open ? askDrawerId : undefined}
              onClick={open ? () => onToggle('valueSet') : () => onNeedsValue('valueSet')}
            >
              <BracesIcon aria-hidden />
            </IconButton>
          ),
          ...metaEnd
        ]}
        trailing={
          runWithAgent ? (
            // One element for idle, in-flight and working, so focus stays on it when the agent takes the item.
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  className={busy ? undefined : ARIA_DISABLED_DIM_CLASS}
                  type="button"
                  variant="ghost"
                  size="xs-compact"
                  aria-disabled={runBlocked}
                  aria-label={runWithAgentName(item)}
                  aria-describedby={runBlocked && reason !== null ? hintId : undefined}
                  loading={busy}
                  onClick={() => {
                    if (!runBlocked) onRunWithAgent()
                  }}
                >
                  <PlayIcon aria-hidden />
                  {RUN_WITH_AGENT_LABEL}
                </Button>
              </TooltipTrigger>
              {reason !== null && <TooltipContent>{reason}</TooltipContent>}
            </Tooltip>
          ) : undefined
        }
      >
        <>
          {actionsStart}
          {awaitingInput ? (
            // One control, not two: the Needs a value call to action is also the form's toggle and focus-return target.
            <Button
              ref={disclosureRef}
              id={triggerIds.ask}
              type="button"
              variant="outline"
              size="xs-compact"
              aria-expanded={open}
              aria-controls={open ? askDrawerId : undefined}
              aria-label={`Needs a value: ${item.text}`}
              onClick={open ? () => onToggle('disclosure') : () => onNeedsValue()}
            >
              <PencilLineIcon aria-hidden />
              Needs a value
            </Button>
          ) : (
            <IconButton
              ref={disclosureRef}
              id={triggerIds.ask}
              variant="ghost-muted"
              size="icon-xs"
              label={`Ask or provide a value for ${item.text}`}
              aria-expanded={open}
              aria-controls={open ? askDrawerId : undefined}
              onClick={() => onToggle('disclosure')}
            >
              <MessageSquareTextIcon aria-hidden />
            </IconButton>
          )}
          {runNow && (
            // Icon-only: the label names the step and fills the tooltip; the missed state keeps its outline so it never relies on colour alone.
            <IconButton
              variant={runState === 'missed' ? 'outline' : 'ghost-muted'}
              size="icon-xs"
              label={`Run now: ${item.text}`}
              // `aria-disabled`, never `disabled`, so focus stays and the reason can be read.
              aria-disabled={runNowBlocked}
              aria-describedby={runNowHint !== null ? runNowHintId : undefined}
              loading={inFlight}
              onClick={() => {
                if (!runNowBlocked) onRunNow?.()
              }}
            >
              <FastForwardIcon aria-hidden />
            </IconButton>
          )}
        </>
      </ChecklistRail>
      {belowRail}
      {reason !== null && (
        <p id={hintId} className={reasonVisible ? 'text-xs text-muted-foreground' : 'sr-only'}>
          {reason}
        </p>
      )}
      {runNow && runNowHint !== null && (
        <p id={runNowHintId} className={runNowAvailable ? 'sr-only' : 'text-xs text-muted-foreground'}>
          {runNowHint}
        </p>
      )}
      <ItemNoteLine note={note} />
      {drawer}
      {open && (
        <ChecklistDrawer id={askDrawerId} label={drawerLabel('askValue', item.text)} triggerId={triggerId ?? triggerIds.ask} fallbackTriggerIds={drawerTriggerIds('askValue', item.id)} focusOnOpen={false} onClose={onClose}>
          <div className="flex flex-col gap-1">
            {hasValue && (
              <p className="whitespace-pre-wrap break-words text-xs">
                <span className="text-muted-foreground">Value: </span>
                {item.value}
              </p>
            )}
            <AskValueDrawer
              itemText={item.text}
              text={text}
              agentRunning={agentRunning}
              inFlight={inFlight}
              needsValue={awaitingInput || triggerId === triggerIds.valueSet}
              textareaRef={textareaRef}
              onTextChange={onTextChange}
              onSend={onSend}
              onClose={onClose}
            />
          </div>
        </ChecklistDrawer>
      )}
    </div>
  )
}

/** The Dependencies drawer's body, read from the store only while the drawer is open so a closed row does not follow every other item's change. */
function DependenciesDrawerBody({ sessionId, checklistId, item }: { sessionId: string; checklistId: string; item: ChecklistItem }) {
  const items = useChecklistStore((state) => selectSessionChecklist(state, sessionId).checklist?.items)
  return (
    <DependenciesDrawer
      sessionId={sessionId}
      checklistId={checklistId}
      item={item}
      items={items ?? []}
      onReveal={(itemId) => useChecklistStore.getState().requestReveal({ sessionId, checklistId, itemId })}
    />
  )
}

interface ChecklistItemControlsProps {
  sessionId: string
  checklistId: string
  item: ChecklistItem
  agentRunning: boolean
  /** The row's rail metadata, actions and under-rail lines; see `ChecklistItemControlsView`. */
  metaStart?: readonly ReactNode[]
  metaEnd?: readonly ReactNode[]
  actionsStart?: ReactNode
  belowRail?: ReactNode
}

/** Wires one item's controls to the drafts store and the send path; only this item's slice re-renders it. */
export function ChecklistItemControls({ sessionId, checklistId, item, agentRunning: openSessionRunning, metaStart, metaEnd, actionsStart, belowRail }: ChecklistItemControlsProps) {
  // The turn goes to the step's Manager, so whether "the agent" is running is that Session's state, not the open panel's.
  const targetId = itemTargetSession(item, sessionId)
  const target = useSessionsStore((s) => s.sessions.find((x) => x.id === targetId))
  const agentRunning = targetId === sessionId ? openSessionRunning : (target?.status ?? 'stopped') !== 'stopped'
  const runNowAvailable = canRunNowTo(agentRunning, target?.stopReason, target?.terminatedUnexpectedly === true, !!target?.archivedAt)
  const key = draftKey({ sessionId, checklistId, itemId: item.id })
  const runState = useChecklistClockStore((s) => autoRunState(item, s.now))
  const openDrawer = useChecklistDraftsStore((s) => selectOpenDrawer(s, key))
  const open = openDrawer?.kind === 'askValue'
  const draft = useChecklistDraftsStore((s) => s.drafts[key])
  const inFlight = useChecklistDraftsStore((s) => s.inFlight[key] === true)
  const stored = useChecklistDraftsStore((s) => s.notes[key])
  const note = stored !== undefined && !isNoteStale(stored.stamp, item) ? stored : undefined
  const rootRef = useRef<HTMLDivElement>(null)
  const disclosureRef = useRef<HTMLButtonElement>(null)
  // Read at focus time: sending a value can swap "Needs a value" for the Ask control, so the clicked-from element may be gone.
  const disclosureTarget = { focus: () => disclosureRef.current?.focus() }
  const valueSetRef = useRef<HTMLButtonElement>(null)
  const valueSetTarget = { focus: () => valueSetRef.current?.focus() }
  // The control the open form came from; every open sets it and every close path returns focus there.
  const openedFromValueSet = useRef(false)
  const closeTarget = () => (openedFromValueSet.current ? valueSetTarget : disclosureTarget)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const wasOpen = useRef(open)
  const text = draft?.text ?? ''

  useEffect(() => {
    if (shouldFocusOnOpen(wasOpen.current, open)) textareaRef.current?.focus()
    wasOpen.current = open
  }, [open])

  const drafts = useChecklistDraftsStore.getState
  const openForm = (fromValueSet = false) => {
    openedFromValueSet.current = fromValueSet
    const ids = { ask: drawerTriggerId('ask', item.id), valueSet: drawerTriggerId('valueSet', item.id) }
    drafts().openDrawer(key, 'askValue', fromValueSet ? ids.valueSet : ids.ask)
  }
  const stillWanted = () =>
    canRefocusAfterSend({
      focusInsideItem: rootRef.current?.contains(document.activeElement) === true,
      focusOnBody: document.activeElement === document.body
    })

  const sideDrawer =
    openDrawer !== undefined && openDrawer.kind !== 'askValue' ? (
      <ChecklistDrawer key={openDrawer.kind} id={drawerId(openDrawer.kind, item.id)} label={drawerLabel(openDrawer.kind, item.text)} triggerId={openDrawer.triggerId} fallbackTriggerIds={drawerTriggerIds(openDrawer.kind, item.id)} onClose={() => drafts().closeDrawer(key)}>
        {openDrawer.kind === 'schedule' ? <ScheduleDrawer sessionId={sessionId} checklistId={checklistId} item={item} /> : <DependenciesDrawerBody sessionId={sessionId} checklistId={checklistId} item={item} />}
      </ChecklistDrawer>
    ) : undefined

  return (
    <ChecklistItemControlsView
      item={item}
      open={open}
      text={text}
      agentRunning={agentRunning}
      runNowAvailable={runNowAvailable}
      runState={runState}
      inFlight={inFlight}
      note={note}
      rootRef={rootRef}
      disclosureRef={disclosureRef}
      valueSetRef={valueSetRef}
      textareaRef={textareaRef}
      metaStart={metaStart}
      metaEnd={metaEnd}
      actionsStart={actionsStart}
      belowRail={belowRail}
      drawer={sideDrawer}
      triggerId={openDrawer?.triggerId}
      onToggle={(returnFocusTo) => (open ? dismissForm(() => drafts().closeDrawer(key), returnFocusTo === 'valueSet' ? valueSetTarget : returnFocusTo === 'disclosure' ? disclosureTarget : closeTarget()) : openForm())}
      onNeedsValue={(openedFrom) => {
        openForm(openedFrom === 'valueSet')
        textareaRef.current?.focus()
      }}
      onRunWithAgent={() => {
        // Announce only once the send went: a refusal shows its own note, and "Running" would then be false.
        void sendItemAction({ sessionId, itemId: item.id, action: 'complete', agentRunning }).then((sent) => {
          if (sent) useChecklistStore.getState().announce(sessionId, `Running with agent: ${item.text}`)
        })
      }}
      onRunNow={() => void runItemNow({ sessionId, itemId: item.id, agentRunning: runNowAvailable })}
      onTextChange={(next) => drafts().setText(key, next)}
      onSend={(sentMode) => void submitAndRefocus(() => sendItemAction({ sessionId, itemId: item.id, action: sentMode, text, agentRunning }), closeTarget(), stillWanted)}
      onClose={() => dismissForm(() => drafts().closeDrawer(key), closeTarget())}
    />
  )
}
